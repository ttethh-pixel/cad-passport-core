using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Windows.Data.Pdf;
using IAsyncAction = Windows.Foundation.IAsyncAction;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage;
using Windows.Storage.Streams;

internal static class DrawingOcr
{
    private sealed class Failure : Exception
    {
        internal readonly string Code;
        internal Failure(string code, string message) : base(message) { Code = code; }
    }
    private sealed class Word
    {
        internal string Text;
        internal double[] Box;
        internal double Confidence;
    }
    private static readonly Stopwatch Clock = Stopwatch.StartNew();
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 12 * 1024 * 1024 };
    private static readonly CultureInfo Number = CultureInfo.InvariantCulture;

    private static int Main(string[] args)
    {
        Console.OutputEncoding = new UTF8Encoding(false);
        try
        {
            if (args.Length == 4 && args[0] == "pdf")
            {
                RenderPdf(args[1], args[2], args[3]);
                return 0;
            }
            if (args.Length != 4) throw new Failure("invalid_input", "Expected an image path, mode, box list and engine.");
            string file = args[0], mode = args[1];
            if (!Path.IsPathRooted(file) || file.StartsWith(@"\\") || !File.Exists(file) ||
                !new[] { ".png", ".jpg", ".jpeg", ".bmp" }.Contains(Path.GetExtension(file).ToLowerInvariant()) ||
                new FileInfo(file).Length > 32 * 1024 * 1024)
                throw new Failure("invalid_image", "Supply a local JPG, PNG or BMP no larger than 32 MiB.");
            using (var image = new Bitmap(file))
            {
                if ((long)image.Width * image.Height > 25000000)
                    throw new Failure("invalid_image", "Drawing exceeds 25 megapixels.");
                switch (mode)
                {
                    case "fragment":
                        using (var cropped = image.Clone(ParseFragmentBox(args[2], image), PixelFormat.Format24bppRgb))
                            Console.Write(Png(cropped));
                        break;
                    case "region": case "region_digits":
                        using (var cropped = image.Clone(ParseFragmentBox(args[2], image), PixelFormat.Format24bppRgb))
                            Console.Write(Json.Serialize(Recognize(cropped, false, args[3], focused: true, digits: mode == "region_digits")));
                        break;
                    case "region_oriented": case "region_oriented_digits":
                        Console.Write(Json.Serialize(RecognizeOriented(image, args[2], args[3], mode == "region_oriented_digits")));
                        break;
                    case "ink": Console.Write(Json.Serialize(Ink(image))); break;
                    case "radial_traces": Console.Write(Json.Serialize(ReadRadialTraces(image, args[2]))); break;
                    case "strokes": Console.Write(Json.Serialize(Strokes(image, ParseFragmentBox(args[2], image), args[3] == "circles"))); break;
                    case "dimension_candidates": Console.Write(Json.Serialize(DimensionCandidates(image, args[2], args[3]))); break;
                    case "overlay":
                        using (var preview = Preview(image, 1400))
                        using (var graphics = Graphics.FromImage(preview))
                        using (var fill = new SolidBrush(Color.FromArgb(65, 255, 120, 0)))
                        using (var pen = new Pen(Color.DarkOrange, 3))
                        {
                            foreach (var item in args[2].Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries))
                            {
                                var rect = ParseBox(item, image);
                                float sx = (float)preview.Width / image.Width, sy = (float)preview.Height / image.Height;
                                graphics.FillRectangle(fill, rect.X * sx, rect.Y * sy, rect.Width * sx, rect.Height * sy);
                                graphics.DrawRectangle(pen, rect.X * sx, rect.Y * sy, rect.Width * sx, rect.Height * sy);
                            }
                            Console.Write(Png(preview));
                        }
                        break;
                    case "sheet": case "tiles": Console.Write(Json.Serialize(Recognize(image, mode == "tiles", args[3]))); break;
                    default: throw new Failure("invalid_mode", "Unknown image processing mode.");
                }
            }
            return 0;
        }
        catch (Exception error)
        {
            var failure = error as Failure;
            Console.Error.WriteLine(Json.Serialize(new { code = failure == null ? "image_processing_failed" : failure.Code,
                message = error.Message }));
            return 1;
        }
    }

    // Windows.Data.Pdf: PdfDocument.LoadFromFileAsync and PdfPage.RenderToStreamAsync.
    private static void RenderPdf(string file, string folder, string selection)
    {
        if (!Path.IsPathRooted(file) || !File.Exists(file) ||
            !String.Equals(Path.GetExtension(file), ".pdf", StringComparison.OrdinalIgnoreCase) ||
            new FileInfo(file).Length > 20 * 1024 * 1024 ||
            !Path.IsPathRooted(folder) || !Directory.Exists(folder))
            throw new Failure("invalid_pdf", "Expected a readable PDF up to 20 MB and an existing output folder.");
        uint requested;
        if (!UInt32.TryParse(selection, NumberStyles.None, Number, out requested))
            throw new Failure("pdf_page", "Invalid PDF page number.");
        PdfDocument document = WinResult<PdfDocument>(PdfDocument.LoadFromFileAsync(
            WinResult<StorageFile>(StorageFile.GetFileFromPathAsync(file))));
        uint count = document.PageCount;
        if (count == 0 || requested > count)
            throw new Failure("pdf_page", count.ToString(Number));
        if (requested == 0 && count > 10)
            throw new Failure("pdf_many_pages", count.ToString(Number));
        var pages = new List<uint>();
        for (uint index = requested == 0 ? 0 : requested - 1; index < (requested == 0 ? count : requested); index++)
        {
            using (var page = document.GetPage(index))
            {
                var size = page.Size;
                double longest = Math.Max(size.Width, size.Height);
                if (size.Width <= 0 || size.Height <= 0 || Double.IsInfinity(longest) || Double.IsNaN(longest))
                    throw new Failure("invalid_pdf", "PDF page size is invalid.");
                double scale = Math.Min(200.0 / 96.0, 3000 / longest);
                var options = new PdfPageRenderOptions {
                    BitmapEncoderId = BitmapEncoder.PngEncoderId,
                    DestinationWidth = (uint)Math.Max(1, Math.Round(size.Width * scale)),
                    DestinationHeight = (uint)Math.Max(1, Math.Round(size.Height * scale)),
                };
                string output = Path.Combine(folder, (index + 1).ToString(Number) + ".png");
                using (new FileStream(output, FileMode.CreateNew, FileAccess.Write)) { }
                var target = WinResult<StorageFile>(StorageFile.GetFileFromPathAsync(output));
                using (var stream = WinResult<IRandomAccessStream>(target.OpenAsync(FileAccessMode.ReadWrite)))
                    WaitForWinAction(page.RenderToStreamAsync(stream, options));
                pages.Add(index + 1);
            }
        }
        Console.Write(Json.Serialize(pages));
    }

    private static void WaitForWinAction(IAsyncAction action)
    {
        var extensions = Type.GetType("System.WindowsRuntimeSystemExtensions, System.Runtime.WindowsRuntime, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089", true);
        var asTask = extensions.GetMethods().Single(method => method.Name == "AsTask" &&
            !method.IsGenericMethod && method.GetParameters().Length == 1 &&
            method.GetParameters()[0].ParameterType == typeof(IAsyncAction));
        var task = (Task)asTask.Invoke(null, new object[] { action });
        if (!task.Wait(TimeLeft())) throw new Failure("pdf_timeout", "PDF rendering timed out.");
        task.GetAwaiter().GetResult();
    }

    private static Rectangle ParseFragmentBox(string input, Bitmap image)
    {
        var box = ParseBox(input, image);
        if ((long)box.Width * box.Height > 4000000)
            throw new Failure("invalid_box", "Fragment exceeds 4 megapixels.");
        return box;
    }

    private static Rectangle ParseBox(string input, Bitmap image)
    {
        var parts = input.Split(',');
        var values = new int[4];
        if (parts.Length != 4 || !parts.Select((value, i) => Int32.TryParse(value, NumberStyles.Integer, Number, out values[i])).All(ok => ok))
            throw new Failure("invalid_box", "Supply integral [x,y,width,height].");
        int x = values[0], y = values[1], w = values[2], h = values[3];
        if (x < 0 || y < 0 || w <= 0 || h <= 0 || (long)x + w > image.Width || (long)y + h > image.Height)
            throw new Failure("invalid_box", "Region is outside the drawing.");
        return new Rectangle(x, y, w, h);
    }

    private static string Png(Bitmap image)
    {
        using (var stream = new MemoryStream())
        {
            image.Save(stream, ImageFormat.Png);
            return Convert.ToBase64String(stream.ToArray());
        }
    }

    private static Bitmap Preview(Bitmap original, int limit)
    {
        double scale = Math.Min(1.0, (double)limit / Math.Max(original.Width, original.Height));
        var preview = new Bitmap(Math.Max(1, (int)Math.Round(original.Width * scale)),
                                 Math.Max(1, (int)Math.Round(original.Height * scale)));
        using (var graphics = Graphics.FromImage(preview))
        {
            graphics.Clear(Color.White);
            graphics.DrawImage(original, 0, 0, preview.Width, preview.Height);
        }
        return preview;
    }

    private static object Ink(Bitmap image)
    {
        using (var preview = Preview(image, 220))
        {
            var mask = InkMask(preview, 500);
            var points = new List<int[]>();
            for (int y = 0; y < preview.Height; y++)
            for (int x = 0; x < preview.Width; x++)
            {
                if (!mask[x, y]) continue;
                points.Add(new[] {
                    (int)Math.Round((x + .5) / preview.Width * image.Width),
                    (int)Math.Round((y + .5) / preview.Height * image.Height)
                });
            }
            var layoutCandidates = LayoutCandidates(mask, image.Size);
            if (layoutCandidates.Length == 0 && Math.Max(image.Width, image.Height) > 220)
            {
                // The low-resolution audit can lose thin or low contrast projection lines.
                using (var detail = Preview(image, 660))
                    layoutCandidates = LayoutCandidates(InkMask(detail, 620), image.Size);
            }
            return new { width = image.Width, height = image.Height, points, layout_candidates = layoutCandidates };
        }
    }

    private static bool[,] InkMask(Bitmap image, int cutoff)
    {
        var rows = new int[image.Height];
        var columns = new int[image.Width];
        var mask = new bool[image.Width, image.Height];
        for (int y = 0; y < image.Height; y++)
        for (int x = 0; x < image.Width; x++)
        {
            var pixel = image.GetPixel(x, y);
            if (pixel.R + pixel.G + pixel.B >= cutoff) continue;
            mask[x, y] = true;
            rows[y]++;
            columns[x]++;
        }
        for (int y = 0; y < image.Height; y++)
        for (int x = 0; x < image.Width; x++)
        {
            if (!mask[x, y]) continue;
            double fx = (x + .5) / image.Width, fy = (y + .5) / image.Height;
            double dx = Math.Min(fx, 1 - fx), dy = Math.Min(fy, 1 - fy);
            if (dx < .015 || dy < .015 ||
                (dx < .08 && columns[x] > .75 * image.Height) ||
                (dy < .08 && rows[y] > .75 * image.Width))
                mask[x, y] = false;
        }
        return mask;
    }

    private static int[][] LayoutCandidates(bool[,] ink, Size source)
    {
        int width = ink.GetLength(0), height = ink.GetLength(1);
        var candidates = new List<Rectangle>();
        var queue = new Queue<Point>();
        for (int y = 0; y < height; y++)
        for (int x = 0; x < width; x++)
        {
            if (!ink[x, y]) continue;
            ink[x, y] = false;
            queue.Enqueue(new Point(x, y));
            int left = x, top = y, right = x, bottom = y;
            while (queue.Count > 0)
            {
                Point point = queue.Dequeue();
                left = Math.Min(left, point.X);
                top = Math.Min(top, point.Y);
                right = Math.Max(right, point.X);
                bottom = Math.Max(bottom, point.Y);
                for (int dy = -1; dy <= 1; dy++)
                for (int dx = -1; dx <= 1; dx++)
                {
                    int nx = point.X + dx, ny = point.Y + dy;
                    if (nx < 0 || ny < 0 || nx >= width || ny >= height || !ink[nx, ny]) continue;
                    ink[nx, ny] = false;
                    queue.Enqueue(new Point(nx, ny));
                }
            }
            if (right - left < width / 12.0 || bottom - top < height / 12.0) continue;
            // Extend by one preview pixel to cover downsampling at the stroke boundary.
            left = Math.Max(0, left - 1) * source.Width / width;
            top = Math.Max(0, top - 1) * source.Height / height;
            right = (Math.Min(width, right + 2) * source.Width + width - 1) / width;
            bottom = (Math.Min(height, bottom + 2) * source.Height + height - 1) / height;
            candidates.Add(Rectangle.FromLTRB(left, top, right, bottom));
        }
        return candidates.OrderByDescending(box => (long)box.Width * box.Height).Take(12)
            .Select(box => new[] { box.X, box.Y, box.Width, box.Height }).ToArray();
    }

    private sealed class StrokeBand
    {
        internal int Start, End, FirstScan, LastScan;
        internal int LongestStart, LongestEnd, LongestScan;
        internal int Length { get { return End - Start + 1; } }
        internal int LongestLength { get { return LongestEnd - LongestStart + 1; } }
        internal int Thickness { get { return LastScan - FirstScan + 1; } }
    }


    public sealed class RadialTraceRequest
    {
        public int[] center_px { get; set; }
        public int[] toward_px { get; set; }
        public int[] radius_range_px { get; set; }
    }

    private static object[] ReadRadialTraces(Bitmap image, string request)
    {
        var traces = Json.Deserialize<RadialTraceRequest[]>(request);
        if (traces == null || traces.Length < 1 || traces.Length > 4)
            throw new Failure("invalid_input", "Supply one to four radial traces.");
        return traces.Select(trace => ReadRadialTrace(image, trace)).ToArray();
    }

    private static object ReadRadialTrace(Bitmap image, RadialTraceRequest trace)
    {
        const int halfWidth = 8;
        var center = trace == null ? null : trace.center_px;
        var toward = trace == null ? null : trace.toward_px;
        var radii = trace == null ? null : trace.radius_range_px;
        if (center == null || toward == null || radii == null || center.Length != 2 || toward.Length != 2 ||
            radii.Length != 2 || radii[0] < 12 || radii[1] <= radii[0] || radii[1] - radii[0] > 200 ||
            !InsideImage(center, image) || !InsideImage(toward, image))
            throw new Failure("invalid_input", "A trace needs two in-image points and a radius interval of up to 200 pixels.");
        double dx = toward[0] - center[0], dy = toward[1] - center[1];
        double distance = Math.Sqrt(dx * dx + dy * dy);
        if (distance < radii[1])
            throw new Failure("invalid_input", "The end of the radial interval must precede the through point.");
        dx /= distance;
        dy /= distance;
        int x0 = (int)Math.Floor(center[0] + Math.Min(dx * radii[0], dx * radii[1]) - halfWidth) - 1;
        int y0 = (int)Math.Floor(center[1] + Math.Min(dy * radii[0], dy * radii[1]) - halfWidth) - 1;
        int x1 = (int)Math.Ceiling(center[0] + Math.Max(dx * radii[0], dx * radii[1]) + halfWidth) + 2;
        int y1 = (int)Math.Ceiling(center[1] + Math.Max(dy * radii[0], dy * radii[1]) + halfWidth) + 2;
        if (x0 < 0 || y0 < 0 || x1 > image.Width || y1 > image.Height)
            throw new Failure("invalid_input", "The full radial strip must fit in the drawing.");

        var mask = StrokeMask(image, Rectangle.FromLTRB(x0, y0, x1, y1), 550, 72);
        var values = new int[radii[1] - radii[0] + 1][];
        for (int radius = radii[0]; radius <= radii[1]; radius++)
        {
            int width = 0, ink = 0, first = -halfWidth;
            for (int offset = -halfWidth; offset <= halfWidth + 1; offset++)
            {
                int x = (int)Math.Round(center[0] + dx * radius - dy * offset);
                int y = (int)Math.Round(center[1] + dy * radius + dx * offset);
                if (offset <= halfWidth && mask[y - y0, x - x0])
                {
                    ink++;
                    continue;
                }
                // Keep strokes connected to the ray. Off-axis marks are recorded separately as total ink.
                if (first <= 2 && offset - 1 >= -2)
                    width = Math.Max(width, offset - first);
                first = offset + 1;
            }
            values[radius - radii[0]] = new[] { radius, width, ink };
        }
        return new {
            center_px = center, toward_px = toward, radius_range_px = radii, samples = values,
            off_axis_ink = ReadOffAxisInk(image, center, radii, Math.Atan2(dy, dx))
        };
    }


    private static object[] ReadOffAxisInk(Bitmap image, int[] center, int[] radii, double direction)
    {
        // The radius spread of ink away from the leader distinguishes a contour from the arrow itself.
        var offsets = new[] { -20, -15, -12, -8, -5, -3, 3, 5, 8, 12, 15, 20 };
        return offsets.Select(offset =>
        {
            double angle = direction + offset * Math.PI / 180;
            double dx = Math.Cos(angle), dy = Math.Sin(angle);
            var ink = new List<int>();
            int endX = (int)Math.Round(center[0] + dx * radii[1]);
            int endY = (int)Math.Round(center[1] + dy * radii[1]);
            if (endX >= 0 && endX < image.Width && endY >= 0 && endY < image.Height)
            {
                for (int radius = radii[0]; radius <= radii[1]; radius++)
                {
                    int x = (int)Math.Round(center[0] + dx * radius);
                    int y = (int)Math.Round(center[1] + dy * radius);
                    Color color = image.GetPixel(x, y);
                    if (color.R + color.G + color.B < 625)
                        ink.Add(radius);
                }
            }
            return (object)new { offset_deg = offset, ink_radii_px = ink };
        }).ToArray();
    }

    private static bool InsideImage(int[] point, Bitmap image)
    {
        return point[0] >= 0 && point[0] < image.Width && point[1] >= 0 && point[1] < image.Height;
    }
    private static object Strokes(Bitmap image, Rectangle box, bool includeCircles)
    {
        const int perAxisLimit = 32;
        var ink = StrokeMask(image, box);
        var horizontal = ScanStrokes(ink, box, true);
        var vertical = ScanStrokes(ink, box, false);
        var result = new {
            width = image.Width,
            height = image.Height,
            box = new[] { box.X, box.Y, box.Width, box.Height },
            strokes = horizontal.Take(perAxisLimit).Select(band => StrokeCandidate(band, box, true))
                .Concat(vertical.Take(perAxisLimit).Select(band => StrokeCandidate(band, box, false))).ToArray(),
            truncated = horizontal.Count > perAxisLimit || vertical.Count > perAxisLimit
        };
        if (!includeCircles)
        {
            if (box.Width > 24 || box.Height > 24) return result;
            var glyph = StrokeMask(image, box, 610);
            var rows = new int[box.Height];
            for (int y = 0; y < box.Height; y++)
                for (int x = 0; x < box.Width; x++)
                    if (glyph[y, x]) rows[y] |= 1 << x;
            return new { result.width, result.height, result.box, result.strokes, result.truncated, glyph_rows = rows };
        }
        return new { result.width, result.height, result.box, result.strokes, result.truncated,
            circles = CircularStrokes(image, box), parallel_diagonal_runs = ParallelDiagonalRuns(image, box) };
    }


    private sealed class DiagonalRun
    {
        internal int Start, End;
    }

    private static int[] ParallelDiagonalRuns(Bitmap image, Rectangle box)
    {
        const int maxSide = 870;
        double scale = Math.Min(1, maxSide / (double)Math.Max(box.Width, box.Height));
        int width = Math.Max(1, (int)Math.Round(box.Width * scale));
        int height = Math.Max(1, (int)Math.Round(box.Height * scale));
        var region = new Rectangle(0, 0, width, height);
        bool[,] ink;
        using (var preview = new Bitmap(width, height, PixelFormat.Format24bppRgb))
        {
            using (var graphics = Graphics.FromImage(preview))
                graphics.DrawImage(image, region, box, GraphicsUnit.Pixel);
            ink = StrokeMask(preview, region, 630, height <= 20 && width >= 24 ? 54 : 255);
        }
        var result = new int[2];
        for (int side = 0; side < result.Length; side++)
        {
            int sign = side == 0 ? -1 : 1;
            foreach (double slope in new[] { 0.83, 0.91, 1.0, 1.1, 1.2 })
                result[side] = Math.Max(result[side], CountParallelDiagonalRuns(ink, width, height, sign, slope));
            if (height >= 9 && height <= 20 && width >= 24)
                result[side] = Math.Max(result[side], CountNarrowHatchTracks(ink, width, height, sign));
        }
        return result;
    }

    private static int CountNarrowHatchTracks(bool[,] ink, int width, int height, int sign)
    {
        // A thin radial strip can contain several hatch lines without a shared horizontal run.
        var counts = new int[width + height - 1];
        int offset = sign < 0 ? width - 1 : 0;
        for (int y = 0; y < height; y++)
            for (int x = 0; x < width; x++)
                if (ink[y, x]) counts[offset + y + sign * x]++;

        var peaks = new List<int>();
        for (int i = 3; i < counts.Length - 3; i++)
        {
            if (counts[i] < 4 || counts[i] < 2 + Math.Max(counts[i - 3], counts[i + 3]))
                continue;
            if (counts[i] < counts[i - 1] || counts[i] <= counts[i + 1])
                continue;
            peaks.Add(i);
        }
        var peaksByOffset = new HashSet<int>(peaks);
        int best = 0;
        foreach (int start in peaks)
            for (int pitch = 4; pitch <= 23; pitch++)
            {
                int tracks = 1;
                for (int next = start + pitch; next < counts.Length; next += pitch)
                {
                    if (!peaksByOffset.Contains(next - 1) && !peaksByOffset.Contains(next) &&
                        !peaksByOffset.Contains(next + 1)) break;
                    tracks++;
                }
                best = Math.Max(best, tracks);
            }
        return best >= 4 ? Math.Min(200, best) : 0;
    }

    private static int CountParallelDiagonalRuns(bool[,] ink, int width, int height, int sign, double slope)
    {
        var shift = Enumerable.Range(0, width).Select(x => (int)Math.Round(x * slope)).ToArray();
        int maxShift = shift[width - 1], zero = maxShift;
        var tracks = new List<DiagonalRun>[height + 2 * maxShift];
        for (int t = -maxShift; t < height + maxShift; t++)
        {
            int low = Math.Max(0, (int)Math.Floor((sign > 0 ? -t : t - height + 1) / slope) - 1);
            int high = Math.Min(width - 1, (int)Math.Ceiling((sign > 0 ? height - 1 - t : t) / slope) + 1);
            int start = -1, end = -1;
            for (int x = low; x <= high; x++)
            {
                int y = t + sign * shift[x];
                if (y < 0 || y >= height || !ink[y, x]) continue;
                if (end >= 0 && x - end > 2)
                {
                    AddDiagonalRun(tracks, t + zero, start, end);
                    start = -1;
                }
                if (start < 0) start = x;
                end = x;
            }
            AddDiagonalRun(tracks, t + zero, start, end);
        }

        var locations = new HashSet<int>();
        const int minSpan = 4;
        for (int index = 0; index < tracks.Length; index++)
        {
            var list = tracks[index];
            if (list == null) continue;
            foreach (var run in list)
            {
                // Test four distinct stripes with one shared span and a common pitch.
                // Counts are local raster evidence. Axonometric views can also be hatched.
                for (int pitch = 3; pitch <= 16 && index + 3 * pitch < tracks.Length; pitch++)
                {
                    bool match = false;
                    for (int x = run.Start; x <= run.End - minSpan && !match; x += 2)
                        match = CoversDiagonalSpan(tracks, index + pitch, x, minSpan) &&
                            CoversDiagonalSpan(tracks, index + 2 * pitch, x, minSpan) &&
                            CoversDiagonalSpan(tracks, index + 3 * pitch, x, minSpan) &&
                            HasDiagonalGaps(ink, shift, sign, index - zero, pitch, x, minSpan);
                    if (!match) continue;
                    locations.Add((index / 3) * width + run.Start / 10);
                    if (locations.Count == 200) return locations.Count;
                    break;
                }
            }
        }
        return locations.Count;
    }

    private static bool HasDiagonalGaps(bool[,] ink, int[] shift, int sign, int offset, int pitch, int x, int span)
    {
        for (int i = 0; i < 3; i++)
        {
            int between = offset + i * pitch + pitch / 2;
            int blanks = 0;
            for (int column = x; column <= x + span; column++)
            {
                int row = between + sign * shift[column];
                if (row >= 0 && row < ink.GetLength(0) && !ink[row, column]) blanks++;
            }
            // A thick solid edge has no blank scan between its parallel pixel tracks.
            if (blanks < (span + 1) / 2) return false;
        }
        return true;
    }

    private static void AddDiagonalRun(List<DiagonalRun>[] tracks, int index, int start, int end)
    {
        if (end - start < 5) return;
        if (tracks[index] == null) tracks[index] = new List<DiagonalRun>();
        tracks[index].Add(new DiagonalRun { Start = start, End = end });
    }

    private static bool CoversDiagonalSpan(List<DiagonalRun>[] tracks, int index, int x, int span)
    {
        for (int i = Math.Max(0, index - 1); i <= Math.Min(index + 1, tracks.Length - 1); i++)
        {
            var runs = tracks[i];
            if (runs == null) continue;
            foreach (var run in runs)
                if (run.Start <= x && run.End >= x + span) return true;
        }
        return false;
    }

    private sealed class CircularTrace
    {
        internal int X, Y, Radius, Hits, ExactHits;
    }

    private static object[] CircularStrokes(Bitmap image, Rectangle box)
    {
        const int maxSide = 520, cell = 3, samples = 48, maxCenters = 240;
        double scale = Math.Min(1.0, maxSide / (double)Math.Max(box.Width, box.Height));
        int width = (int)Math.Round(box.Width * scale), height = (int)Math.Round(box.Height * scale);
        int minimum = Math.Max(6, (int)Math.Ceiling(9 * scale)), maximum = Math.Min(width, height) / 2 - 2;
        if (maximum < minimum) return new object[0];
        var pixels = new Rectangle(0, 0, width, height);
        bool[,] ink;
        using (var preview = new Bitmap(width, height, PixelFormat.Format24bppRgb))
        {
            using (var graphics = Graphics.FromImage(preview))
            {
                graphics.Clear(Color.White);
                graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                graphics.DrawImage(image, pixels, box, GraphicsUnit.Pixel);
            }
            ink = StrokeMask(preview, pixels);
        }

        var votes = new int[(height + cell - 1) / cell, (width + cell - 1) / cell];
        for (int y = 2; y < height - 2; y++)
        for (int x = 2; x < width - 2; x++)
        {
            if (ink[y, x] == ink[y, x + 1] && ink[y, x] == ink[y, x - 1] &&
                ink[y, x] == ink[y - 1, x] && ink[y, x] == ink[y + 1, x]) continue;
            int dx = 0, dy = 0;
            for (int offset = -1; offset <= 1; offset++)
            {
                dx += (ink[y + offset, x + 2] ? 1 : 0) - (ink[y + offset, x - 2] ? 1 : 0);
                dy += (ink[y + 2, x + offset] ? 1 : 0) - (ink[y - 2, x + offset] ? 1 : 0);
            }
            if (dx == 0 && dy == 0) continue;
            double length = Math.Sqrt(dx * dx + dy * dy);
            for (int direction = -1; direction <= 1; direction += 2)
            {
                double nx = direction * dx / length, ny = direction * dy / length;
                for (int radius = minimum; radius <= maximum; radius += cell)
                {
                    int cx = (int)Math.Round(x + radius * nx), cy = (int)Math.Round(y + radius * ny);
                    if (cx < minimum || cy < minimum || cx >= width - minimum || cy >= height - minimum) break;
                    votes[cy / cell, cx / cell]++;
                }
            }
        }
        var centers = new List<int[]>();
        for (int row = 1; row < votes.GetLength(0) - 1; row++)
        for (int column = 1; column < votes.GetLength(1) - 1; column++)
        {
            int count = votes[row, column];
            if (count < 10) continue;
            bool peak = true;
            for (int y = row - 1; y <= row + 1; y++)
            for (int x = column - 1; x <= column + 1; x++)
            {
                int neighbor = votes[y, x];
                if (neighbor > count || (neighbor == count && (y < row || y == row && x < column))) peak = false;
            }
            if (peak) centers.Add(new[] { column * cell + 1, row * cell + 1, count });
        }

        var offsets = Enumerable.Range(0, maximum + 4).Select(radius => Enumerable.Range(0, samples).Select(sample =>
        {
            double angle = sample * Math.PI * 2 / samples;
            return new[] { (int)Math.Round(radius * Math.Cos(angle)), (int)Math.Round(radius * Math.Sin(angle)) };
        }).ToArray()).ToArray();
        var found = new List<CircularTrace>();
        foreach (var center in centers.OrderByDescending(item => item[2]).Take(maxCenters))
        for (int cy = center[1] - 2; cy <= center[1] + 2; cy++)
        for (int cx = center[0] - 2; cx <= center[0] + 2; cx++)
        {
            int limit = Math.Min(maximum, Math.Min(Math.Min(cx, width - 1 - cx), Math.Min(cy, height - 1 - cy)) - 3);
            for (int radius = minimum; radius <= limit; radius++)
            {
                int hits = 0, exact = 0, filled = 0;
                bool valid = true;
                for (int quadrant = 0; quadrant < 4; quadrant++)
                {
                    int hitsBefore = hits;
                    for (int sample = quadrant * 12; sample < (quadrant + 1) * 12; sample++)
                    {
                        var delta = offsets[radius][sample];
                        var inset = offsets[radius - 3][sample];
                        var outset = offsets[radius + 3][sample];
                        if (ink[cy + inset[1], cx + inset[0]] && ink[cy + outset[1], cx + outset[0]]) filled++;
                        if (ink[cy + delta[1], cx + delta[0]])
                        {
                            hits++;
                            exact++;
                            continue;
                        }
                        var inner = offsets[radius - 1][sample];
                        var outer = offsets[radius + 1][sample];
                        if (ink[cy + inner[1], cx + inner[0]] || ink[cy + outer[1], cx + outer[0]]) hits++;
                    }
                    if (hits - hitsBefore < 9) { valid = false; break; }
                }
                if (valid && hits >= 43 && exact >= 27 && filled <= 9)
                    found.Add(new CircularTrace { X = cx, Y = cy, Radius = radius, Hits = hits, ExactHits = exact });
            }
        }
        var selected = new List<CircularTrace>();
        foreach (var circle in found.OrderByDescending(row => row.Hits).ThenByDescending(row => row.ExactHits)
            .ThenByDescending(row => row.Radius).ThenBy(row => row.Y).ThenBy(row => row.X))
        {
            if (selected.Any(other => Math.Abs(other.X - circle.X) <= 4 && Math.Abs(other.Y - circle.Y) <= 4 &&
                Math.Abs(other.Radius - circle.Radius) <= 3)) continue;
            selected.Add(circle);
            if (selected.Count == 24) break;
        }
        double sx = box.Width / (double)width, sy = box.Height / (double)height;
        return selected.Select(row => (object)new {
            center_px = new[] { Math.Round(box.X + row.X * sx, 2), Math.Round(box.Y + row.Y * sy, 2) },
            radius_px = Math.Round(row.Radius * (sx + sy) / 2, 2),
            samples = row.Hits,
            exact_samples = row.ExactHits
        }).ToArray();
    }

    private static bool[,] StrokeMask(Bitmap image, Rectangle box, int threshold = 600, int maxChroma = 255)
    {
        var ink = new bool[box.Height, box.Width];
        var localBox = new Rectangle(0, 0, box.Width, box.Height);
        using (var crop = new Bitmap(box.Width, box.Height, PixelFormat.Format24bppRgb))
        {
            using (var graphics = Graphics.FromImage(crop))
            {
                graphics.Clear(Color.White);
                graphics.DrawImage(image, localBox, box, GraphicsUnit.Pixel);
            }
            var data = crop.LockBits(localBox, ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try
            {
                var row = new byte[box.Width * 3];
                for (int y = 0; y < box.Height; y++)
                {
                    Marshal.Copy(IntPtr.Add(data.Scan0, y * data.Stride), row, 0, row.Length);
                    for (int x = 0; x < box.Width; x++)
                    {
                        int i = 3 * x;
                        int b = row[i], g = row[i + 1], r = row[i + 2];
                        int chroma = Math.Max(r, Math.Max(g, b)) - Math.Min(r, Math.Min(g, b));
                        ink[y, x] = r + g + b < threshold && chroma <= maxChroma;
                    }
                }
            }
            finally { crop.UnlockBits(data); }
        }
        return ink;
    }

    private static List<StrokeBand> ScanStrokes(bool[,] ink, Rectangle box, bool horizontal)
    {
        int along = horizontal ? box.Width : box.Height;
        int across = horizontal ? box.Height : box.Width;
        int minimum = Math.Max(8, (along + 11) / 12);
        var completed = new List<StrokeBand>();
        var active = new List<StrokeBand>();
        var next = new List<StrokeBand>();
        for (int scan = 0; scan < across; scan++)
        {
            int start = -1, last = -1;
            for (int offset = 0; offset <= along; offset++)
            {
                if (offset < along && (horizontal ? ink[scan, offset] : ink[offset, scan]))
                {
                    if (start < 0) start = offset;
                    last = offset;
                    continue;
                }
                // A single blank pixel is tolerated for faint or compressed lines.
                if (start < 0 || (offset < along && offset - last == 1)) continue;
                if (last - start + 1 >= minimum)
                {
                    var band = active.Find(prior => StrokeOverlap(prior, start, last, minimum));
                    if (band == null)
                        band = new StrokeBand { Start = start, End = last, FirstScan = scan,
                            LongestStart = start, LongestEnd = last, LongestScan = scan };
                    else
                    {
                        active.Remove(band);
                        // Track shared support for grouping, but keep the longest observed scan.
                        band.Start = Math.Max(band.Start, start);
                        band.End = Math.Min(band.End, last);
                        if (last - start + 1 > band.LongestLength)
                        {
                            band.LongestStart = start;
                            band.LongestEnd = last;
                            band.LongestScan = scan;
                        }
                    }
                    band.LastScan = scan;
                    next.Add(band);
                }
                start = -1;
            }
            completed.AddRange(active);
            active.Clear();
            var previous = active;
            active = next;
            next = previous;
        }
        completed.AddRange(active);
        return completed.Where(band => band.Thickness <= Math.Max(3, band.Length / 12))
            .OrderByDescending(band => band.LongestLength).ThenBy(band => band.FirstScan)
            .ThenBy(band => band.LongestStart).ToList();
    }

    private static bool StrokeOverlap(StrokeBand band, int start, int end, int minimum)
    {
        int shared = Math.Min(band.End, end) - Math.Max(band.Start, start) + 1;
        int length = end - start + 1;
        // One scan can extend at a crossing or a coincident dimension line.
        return shared >= minimum && 5 * shared >= 4 * Math.Min(band.Length, length)
            && 2 * shared >= Math.Max(band.Length, length);
    }

    private static object StrokeCandidate(StrokeBand band, Rectangle box, bool horizontal)
    {
        int scan = band.Length == band.LongestLength ? band.FirstScan + (band.Thickness - 1) / 2 : band.LongestScan;
        return new {
            axis = horizontal ? "horizontal" : "vertical",
            start_px = horizontal ? new[] { box.X + band.LongestStart, box.Y + scan } :
                new[] { box.X + scan, box.Y + band.LongestStart },
            end_px = horizontal ? new[] { box.X + band.LongestEnd, box.Y + scan } :
                new[] { box.X + scan, box.Y + band.LongestEnd },
            thickness_px = band.Thickness
        };
    }

    private static int TimeLeft()
    {
        return Math.Max(0, 55000 - (int)Math.Min(55000, Clock.ElapsedMilliseconds));
    }

    private static T Wait<T>(Task<T> task)
    {
        if (!task.Wait(TimeLeft())) throw new Failure("ocr_timeout", "Image recognition timed out.");
        return task.GetAwaiter().GetResult();
    }

    private static T WinResult<T>(object operation)
    {
        // Desktop .NET Framework projects the WinRT storage and OCR types from system metadata.
        // Bind the generic AsTask overload at runtime so the build needs no Windows SDK aggregate.
        var extensions = Type.GetType("System.WindowsRuntimeSystemExtensions, System.Runtime.WindowsRuntime, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089", true);
        var asTask = extensions.GetMethods().Single(method => method.Name == "AsTask" &&
            method.IsGenericMethod && method.GetParameters().Length == 1 &&
            method.GetParameters()[0].ParameterType.Name == "IAsyncOperation`1");
        return Wait((Task<T>)asTask.MakeGenericMethod(typeof(T)).Invoke(null, new[] { operation }));
    }

    private static IEnumerable<Word> WindowsWords(OcrEngine engine, string file)
    {
        var image = WinResult<StorageFile>(StorageFile.GetFileFromPathAsync(file));
        using (IRandomAccessStream stream = WinResult<IRandomAccessStream>(image.OpenAsync(FileAccessMode.Read)))
        {
            var decoder = WinResult<BitmapDecoder>(BitmapDecoder.CreateAsync(stream));
            using (var software = WinResult<SoftwareBitmap>(decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore)))
            {
                var result = WinResult<OcrResult>(engine.RecognizeAsync(software));
                foreach (var line in result.Lines)
                foreach (var word in line.Words)
                {
                    var box = word.BoundingRect;
                    yield return new Word { Text = word.Text, Box = new[] { box.X, box.Y, box.Width, box.Height } };
                }
            }
        }
    }

    private static IEnumerable<Word> TesseractWords(string exe, string language, string file, bool singleLine, bool digits,
                                                    bool dimensionMontage = false, int timeoutMs = 55000)
    {
        string data = Path.Combine(Path.GetDirectoryName(exe), "tessdata");
        var info = new ProcessStartInfo(exe, "\"" + file + "\" stdout --tessdata-dir \"" +
            data + "\" -l " + language + " --psm " + (singleLine ? "7" : "11") + " -c tessedit_create_tsv=1 -c tessedit_create_txt=0" +
            (digits ? " -c tessedit_char_whitelist=0123456789+-,." :
                dimensionMontage ? " -c tessedit_char_whitelist=0123456789.," : ""))
        {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = new UTF8Encoding(false), StandardErrorEncoding = new UTF8Encoding(false)
        };
        info.EnvironmentVariables["OMP_THREAD_LIMIT"] = "1";
        string tsv;
        using (var process = Process.Start(info))
        {
            if (process == null) throw new Failure("ocr_unavailable", "Could not start bundled Tesseract.");
            var output = process.StandardOutput.ReadToEndAsync();
            var errors = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(Math.Min(TimeLeft(), timeoutMs)))
            {
                if (!process.HasExited) process.Kill();
                throw new Failure("ocr_timeout", "Tesseract recognition timed out.");
            }
            if (process.ExitCode != 0)
                throw new Failure("ocr_unavailable", "Tesseract returned code " + process.ExitCode + ". " + Wait(errors).Trim());
            tsv = Wait(output);
        }
        foreach (string row in tsv.Split('\n'))
        {
            var cells = row.TrimEnd('\r').Split(new[] { '\t' }, 12);
            if (cells.Length != 12 || cells[0] != "5" || String.IsNullOrWhiteSpace(cells[11])) continue;
            var box = cells.Skip(6).Take(4).Select(cell => Double.Parse(cell, Number)).ToArray();
            double confidence;
            if (!Double.TryParse(cells[10], NumberStyles.Float, Number, out confidence)) confidence = -1;
            yield return new Word { Text = cells[11], Box = box, Confidence = confidence };
        }
    }

    private sealed class DimensionReading
    {
        internal string Text;
        internal int Angle;
        internal RectangleF Box;
        internal double Confidence;
    }

    private static readonly Regex DimensionNumber = new Regex(@"^[0-9]{1,7}(?:[.,][0-9]{1,6})?$", RegexOptions.CultureInvariant);

    private static object DimensionCandidates(Bitmap image, string boxList, string engine)
    {
        if (!String.IsNullOrEmpty(boxList)) throw new Failure("invalid_box", "Dimension candidates use a whole drawing, without a crop box.");
        if (engine != "tesseract") throw new Failure("invalid_engine", "Dimension candidate recognition requires Tesseract.");
        if ((long)image.Width * image.Height > 4000000)
            throw new Failure("invalid_image", "Dimension candidate recognition is limited to 4 megapixels.");
        string exe = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ocr-runtime", "tesseract.exe");
        if (!File.Exists(exe) || !File.Exists(Path.Combine(Path.GetDirectoryName(exe), "tessdata", "eng.traineddata")))
            throw new Failure("ocr_unavailable", "Bundled Tesseract or its English recognition data are missing.");

        const int axisLimit = 45, resultLimit = 96;
        double shrink = Math.Min(1.0, 1200.0 / Math.Max(image.Width, image.Height));
        var working = new Size(Math.Max(1, (int)Math.Round(image.Width * shrink)),
                               Math.Max(1, (int)Math.Round(image.Height * shrink)));
        byte[] gray = DimensionGray(image, working);
        bool truncated;
        var components = DimensionComponents(gray, working, out truncated);
        var horizontal = DimensionGroups(components, false);
        var vertical = DimensionGroups(components, true);
        truncated |= horizontal.Count > axisLimit || vertical.Count > axisLimit;
        var h = horizontal.Take(axisLimit).ToArray();
        var v = vertical.Take(axisLimit).ToArray();
        var readings = new List<DimensionReading>();
        if (h.Length != 0 || v.Length != 0)
        {
            string folder = Path.Combine(Path.GetTempPath(), "tflex-dimension-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(folder);
            string file = Path.Combine(folder, "montage.pgm");
            try
            {
                foreach (int scale in new[] { 6, 8 })
                foreach (int angle in new[] { 0, 90, 270 })
                {
                    if (TimeLeft() == 0) throw new Failure("ocr_timeout", "Dimension candidate recognition timed out.");
                    var crops = angle == 0 ? h : v;
                    if (crops.Length != 0)
                        readings.AddRange(DimensionMontage(gray, working, image.Size, crops, angle, scale, exe, file));
                }
            }
            finally
            {
                File.Delete(file);
                Directory.Delete(folder);
            }
        }

        var distinct = new List<DimensionReading>();
        foreach (var reading in readings.OrderByDescending(row => row.Confidence).ThenBy(row => row.Angle)
                                        .ThenBy(row => row.Box.Y).ThenBy(row => row.Box.X))
        {
            if (distinct.Any(row => row.Text == reading.Text && RectangleOverlap(row.Box, reading.Box) >= .6)) continue;
            distinct.Add(reading);
        }
        return new {
            width = image.Width,
            height = image.Height,
            candidates = distinct.Take(resultLimit).Select(row => new {
                text = row.Text, angle = row.Angle,
                box = new[] { row.Box.X, row.Box.Y, row.Box.Width, row.Box.Height },
                confidence = row.Confidence
            }).ToArray(),
            truncated = truncated || distinct.Count > resultLimit
        };
    }

    private static byte[] DimensionGray(Bitmap image, Size size)
    {
        var gray = new byte[size.Width * size.Height];
        using (var bitmap = new Bitmap(size.Width, size.Height, PixelFormat.Format24bppRgb))
        {
            using (var graphics = Graphics.FromImage(bitmap))
            {
                graphics.Clear(Color.White);
                graphics.InterpolationMode = image.Size == size ?
                    InterpolationMode.NearestNeighbor : InterpolationMode.HighQualityBicubic;
                graphics.DrawImage(image, new Rectangle(Point.Empty, size), new Rectangle(Point.Empty, image.Size), GraphicsUnit.Pixel);
            }
            var data = bitmap.LockBits(new Rectangle(Point.Empty, size), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try
            {
                var row = new byte[size.Width * 3];
                for (int y = 0; y < size.Height; y++)
                {
                    Marshal.Copy(IntPtr.Add(data.Scan0, y * data.Stride), row, 0, row.Length);
                    for (int x = 0; x < size.Width; x++)
                    {
                        int i = 3 * x;
                        gray[y * size.Width + x] = (byte)((299 * row[i + 2] + 587 * row[i + 1] + 114 * row[i] + 500) / 1000);
                    }
                }
            }
            finally { bitmap.UnlockBits(data); }
        }
        return gray;
    }

    private static List<Rectangle> DimensionComponents(byte[] gray, Size size, out bool truncated)
    {
        const int componentLimit = 3000;
        var foreground = Array.ConvertAll(gray, value => value < 225);
        var mask = (bool[])foreground.Clone();
        foreach (bool horizontal in new[] { true, false })
        {
            int across = horizontal ? size.Height : size.Width;
            int along = horizontal ? size.Width : size.Height;
            int step = horizontal ? 1 : size.Width;
            for (int row = 0; row < across; row++)
            {
                int start = 0, first = horizontal ? row * size.Width : row;
                for (int index = 0; index <= along; index++)
                {
                    if (index < along && foreground[first + index * step]) continue;
                    if (index - start >= 25)
                        for (int run = start; run < index; run++)
                            mask[first + run * step] = false;
                    start = index + 1;
                }
            }
        }

        truncated = false;
        var components = new List<Rectangle>();
        var queue = new Queue<int>();
        for (int y = 6; y < size.Height - 6; y++)
        for (int x = 6; x < size.Width - 6; x++)
        {
            int origin = y * size.Width + x;
            if (!mask[origin]) continue;
            mask[origin] = false;
            queue.Enqueue(origin);
            int left = x, top = y, right = x, bottom = y, count = 0;
            while (queue.Count != 0)
            {
                int point = queue.Dequeue(), px = point % size.Width, py = point / size.Width;
                left = Math.Min(left, px); top = Math.Min(top, py);
                right = Math.Max(right, px); bottom = Math.Max(bottom, py);
                count++;
                for (int ny = Math.Max(0, py - 1); ny <= Math.Min(size.Height - 1, py + 1); ny++)
                for (int nx = Math.Max(0, px - 1); nx <= Math.Min(size.Width - 1, px + 1); nx++)
                {
                    int next = ny * size.Width + nx;
                    if (!mask[next]) continue;
                    mask[next] = false;
                    queue.Enqueue(next);
                }
            }
            var bounds = Rectangle.FromLTRB(left, top, right + 1, bottom + 1);
            if (bounds.Width < 2 || bounds.Width > 26 || bounds.Height < 2 || bounds.Height > 26 || count < 4 || count > 170)
                continue;
            if (components.Count == componentLimit)
            {
                truncated = true;
                return components;
            }
            components.Add(bounds);
        }
        return components;
    }

    private static Rectangle FlipDimensionAxes(Rectangle box)
    {
        return new Rectangle(box.Y, box.X, box.Height, box.Width);
    }

    private static List<Rectangle> DimensionGroups(List<Rectangle> components, bool vertical)
    {
        var parts = components.Select(box => vertical ? FlipDimensionAxes(box) : box)
            .OrderBy(box => box.X).ThenBy(box => box.Y).ThenBy(box => box.Right).ThenBy(box => box.Bottom).ToArray();
        var groups = new HashSet<Rectangle>();
        for (int i = 0; i < parts.Length; i++)
        {
            var first = parts[i];
            if (first.Height < 4 || first.Height > 17 || first.Width > 25) continue;
            var group = first;
            for (int j = i + 1; j < parts.Length; j++)
            {
                var next = parts[j];
                if (next.Left > group.Right + 5) break;
                if (next.Right - first.Left > 30 || Math.Max(first.Bottom, next.Bottom) - Math.Min(first.Top, next.Top) > 19)
                    continue;
                int shared = Math.Min(first.Bottom, next.Bottom) - Math.Max(first.Top, next.Top);
                if (shared > 0 && 2 * shared >= Math.Min(first.Height, next.Height))
                    group = Rectangle.Union(group, next);
            }
            double aspect = group.Width / (double)group.Height;
            if (group.Width >= 8 && group.Width <= 32 && group.Height >= 6 && group.Height <= 19 && aspect >= .75 && aspect <= 3.8)
                groups.Add(vertical ? FlipDimensionAxes(group) : group);
        }
        return groups.OrderBy(box => box.X).ThenBy(box => box.Y).ThenBy(box => box.Right).ThenBy(box => box.Bottom).ToList();
    }

    private static IEnumerable<DimensionReading> DimensionMontage(byte[] gray, Size working, Size original,
        Rectangle[] crops, int angle, int scale, string exe, string file)
    {
        const int columns = 5, spacing = 111, border = 28;
        int cellWidth = crops.Max(box => angle == 0 ? box.Width : box.Height) * scale + spacing;
        int cellHeight = crops.Max(box => angle == 0 ? box.Height : box.Width) * scale + spacing;
        var size = new Size(columns * cellWidth, ((crops.Length + columns - 1) / columns) * cellHeight);
        var canvas = new byte[size.Width * size.Height];
        for (int i = 0; i < canvas.Length; i++) canvas[i] = 255;
        var slots = new Rectangle[crops.Length];
        for (int i = 0; i < crops.Length; i++)
        {
            Rectangle crop = crops[i];
            int width = angle == 0 ? crop.Width : crop.Height;
            int height = angle == 0 ? crop.Height : crop.Width;
            var glyph = new byte[width * height];
            for (int y = 0; y < height; y++)
            for (int x = 0; x < width; x++)
            {
                int px = angle == 0 ? x : angle == 90 ? y : crop.Width - 1 - y;
                int py = angle == 0 ? y : angle == 90 ? crop.Height - 1 - x : x;
                glyph[y * width + x] = gray[(crop.Y + py) * working.Width + crop.X + px];
            }
            var scaled = EnlargeDimensionGlyph(glyph, width, height, scale);
            int x0 = i % columns * cellWidth + border, y0 = i / columns * cellHeight + border;
            int scaledWidth = width * scale, scaledHeight = height * scale;
            for (int y = 0; y < scaledHeight; y++)
                Array.Copy(scaled, y * scaledWidth, canvas, (y0 + y) * size.Width + x0, scaledWidth);
            slots[i] = new Rectangle(x0, y0, scaledWidth, scaledHeight);
        }
        SaveDimensionCanvas(canvas, size, file);

        foreach (var word in TesseractWords(exe, "eng", file, false, false, dimensionMontage: true))
        {
            if (word.Text.Length > 18 || !DimensionNumber.IsMatch(word.Text) || word.Confidence < 0 ||
                Double.IsNaN(word.Confidence) || Double.IsInfinity(word.Confidence))
                continue;
            var observed = new RectangleF((float)word.Box[0], (float)word.Box[1], (float)word.Box[2], (float)word.Box[3]);
            if (observed.Width <= 0 || observed.Height <= 0) continue;
            for (int i = 0; i < slots.Length; i++)
            {
                var shared = RectangleF.Intersect(slots[i], observed);
                if (shared.Width * shared.Height < .75 * observed.Width * observed.Height) continue;
                var crop = crops[i];
                float left = (shared.Left - slots[i].Left) / scale, top = (shared.Top - slots[i].Top) / scale;
                float right = (shared.Right - slots[i].Left) / scale, bottom = (shared.Bottom - slots[i].Top) / scale;
                var restored = angle == 0 ? RectangleF.FromLTRB(left, top, right, bottom) :
                    angle == 90 ? RectangleF.FromLTRB(top, crop.Height - right, bottom, crop.Height - left) :
                    RectangleF.FromLTRB(crop.Width - bottom, left, crop.Width - top, right);
                yield return new DimensionReading {
                    Text = word.Text, Angle = angle, Confidence = word.Confidence,
                    Box = RectangleF.FromLTRB((crop.X + restored.Left) * original.Width / working.Width,
                                              (crop.Y + restored.Top) * original.Height / working.Height,
                                              (crop.X + restored.Right) * original.Width / working.Width,
                                              (crop.Y + restored.Bottom) * original.Height / working.Height)
                };
                break;
            }
        }
    }

    private static double DimensionCubic(double distance)
    {
        double x = Math.Abs(distance);
        if (x < 1) return (1.5 * x - 2.5) * x * x + 1;
        return x < 2 ? ((-.5 * x + 2.5) * x - 4) * x + 2 : 0;
    }

    private static byte[] ResampleDimensionAxis(byte[] input, int width, int height, int scale, bool horizontal)
    {
        int along = horizontal ? width : height, across = horizontal ? height : width;
        int span = along * scale;
        var output = new byte[span * across];
        for (int target = 0; target < span; target++)
        {
            double center = (target + .5) / scale - .5;
            int start = Math.Max(0, (int)Math.Floor(center) - 1);
            int stop = Math.Min(along, (int)Math.Floor(center) + 3);
            var weights = new double[stop - start];
            double sum = 0;
            for (int index = start; index < stop; index++)
            {
                double weight = DimensionCubic(center - index);
                weights[index - start] = weight;
                sum += weight;
            }
            for (int row = 0; row < across; row++)
            {
                double value = 0;
                for (int index = start; index < stop; index++)
                    value += weights[index - start] * input[horizontal ? row * width + index : index * width + row];
                output[horizontal ? row * span + target : target * width + row] =
                    (byte)Math.Max(0, Math.Min(255, (int)Math.Floor(value / sum + .5)));
            }
        }
        return output;
    }

    private static byte[] EnlargeDimensionGlyph(byte[] glyph, int width, int height, int scale)
    {
        byte[] x = ResampleDimensionAxis(glyph, width, height, scale, true);
        byte[] result = ResampleDimensionAxis(x, width * scale, height, scale, false);
        int low = result.Min(), high = result.Max();
        if (low < high)
            for (int i = 0; i < result.Length; i++)
                result[i] = (byte)((result[i] - low) * 255 / (high - low));
        return result;
    }

    private static void SaveDimensionCanvas(byte[] canvas, Size size, string file)
    {
        // PGM carries just pixels, so Tesseract estimates the glyph resolution instead of using GDI's page DPI.
        byte[] header = Encoding.ASCII.GetBytes(String.Format(Number, "P5\n{0} {1}\n255\n", size.Width, size.Height));
        using (var stream = new FileStream(file, FileMode.Create, FileAccess.Write))
        {
            stream.Write(header, 0, header.Length);
            stream.Write(canvas, 0, canvas.Length);
        }
    }

    private static double RectangleOverlap(RectangleF first, RectangleF second)
    {
        var shared = RectangleF.Intersect(first, second);
        double area = shared.Width * shared.Height;
        return area / (first.Width * first.Height + second.Width * second.Height - area);
    }

    private static void SaveOcrTile(Bitmap image, string file, int padding)
    {
        if (padding == 0)
        {
            image.Save(file, ImageFormat.Png);
            return;
        }

        using (var padded = new Bitmap(image.Width + 2 * padding, image.Height + 2 * padding, PixelFormat.Format24bppRgb))
        {
            using (var graphics = Graphics.FromImage(padded))
            {
                graphics.Clear(Color.White);
                graphics.DrawImageUnscaled(image, padding, padding);
            }
            padded.Save(file, ImageFormat.Png);
        }
    }

    private static object RecognizeOriented(Bitmap image, string input, string engine, bool digits)
    {
        var parts = input.Split(',');
        int angle;
        if (parts.Length != 5 || !Int32.TryParse(parts[4], NumberStyles.Integer, Number, out angle) ||
            angle < -180 || angle > 180)
            throw new Failure("invalid_box", "Supply [x,y,width,height,rotation_deg], with rotation from -180 to 180.");
        Rectangle box = ParseFragmentBox(String.Join(",", parts.Take(4)), image);
        if (Math.Max(box.Width, box.Height) > 256)
            throw new Failure("invalid_box", "Oriented OCR needs a tight crop up to 256 pixels per side.");
        if (engine != "tesseract")
            throw new Failure("invalid_engine", "Oriented rereading requires Tesseract.");

        string exe = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ocr-runtime", "tesseract.exe");
        string data = Path.Combine(Path.GetDirectoryName(exe), "tessdata");
        string language = digits || !File.Exists(Path.Combine(data, "rus.traineddata")) ? "eng" : "rus+eng";
        if (!File.Exists(exe) || !File.Exists(Path.Combine(data, "eng.traineddata")))
            throw new Failure("ocr_unavailable", "Bundled Tesseract or its English recognition data are missing.");

        const float scale = 5;
        const int padding = 30;
        double radians = angle * Math.PI / 180.0;
        double sin = Math.Sin(radians), cos = Math.Cos(radians);
        int width = (int)Math.Ceiling(scale * (Math.Abs(cos) * box.Width + Math.Abs(sin) * box.Height)) + 2 * padding;
        int height = (int)Math.Ceiling(scale * (Math.Abs(sin) * box.Width + Math.Abs(cos) * box.Height)) + 2 * padding;
        string file = Path.Combine(Path.GetTempPath(), "tflex-ocr-oriented-" + Guid.NewGuid().ToString("N") + ".png");
        try
        {
            using (var tile = new Bitmap(width, height, PixelFormat.Format24bppRgb))
            using (var graphics = Graphics.FromImage(tile))
            using (var gray = new ImageAttributes())
            {
                graphics.Clear(Color.White);
                graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                graphics.TranslateTransform(width / 2f, height / 2f);
                graphics.RotateTransform(angle);
                graphics.ScaleTransform(scale, scale);
                graphics.TranslateTransform(-box.Width / 2f, -box.Height / 2f);
                gray.SetColorMatrix(new ColorMatrix {
                    Matrix00 = .299f, Matrix01 = .299f, Matrix02 = .299f,
                    Matrix10 = .587f, Matrix11 = .587f, Matrix12 = .587f,
                    Matrix20 = .114f, Matrix21 = .114f, Matrix22 = .114f,
                });
                using (var crop = image.Clone(box, PixelFormat.Format24bppRgb))
                    graphics.DrawImage(crop, new Rectangle(0, 0, box.Width, box.Height),
                        0, 0, box.Width, box.Height, GraphicsUnit.Pixel, gray);
                tile.Save(file, ImageFormat.Png);
            }

            var words = new List<object>();
            foreach (var word in TesseractWords(exe, language, file, true, digits, timeoutMs: 2000))
            {
                double[] bounds = word.Box;
                var corners = from x in new[] { bounds[0], bounds[0] + bounds[2] }
                              from y in new[] { bounds[1], bounds[1] + bounds[3] }
                              let u = (x - width / 2.0) / scale
                              let v = (y - height / 2.0) / scale
                              select new { x = cos * u + sin * v + box.Width / 2.0,
                                           y = -sin * u + cos * v + box.Height / 2.0 };
                double left = Math.Max(0, corners.Min(p => p.x)), top = Math.Max(0, corners.Min(p => p.y));
                double right = Math.Min(box.Width, corners.Max(p => p.x)), bottom = Math.Min(box.Height, corners.Max(p => p.y));
                if (left < right && top < bottom)
                    words.Add(new { text = word.Text, angle, box = new[] { left, top, right - left, bottom - top } });
            }
            return new { width = box.Width, height = box.Height, language, engine,
                regions = new[] { new { id = "r0-0", box = new[] { 0, 0, box.Width, box.Height }, words } } };
        }
        finally { File.Delete(file); }
    }

    private static object Recognize(Bitmap image, bool tiled, string requested, bool focused = false, bool digits = false)
    {
        string exe = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ocr-runtime", "tesseract.exe");
        OcrEngine windows = null;
        string language = null;
        if (digits && requested != "tesseract")
            throw new Failure("invalid_engine", "Numeric rereading requires Tesseract.");
        if (requested == "windows")
        {
            try
            {
                var russian = new Language("ru-RU");
                if (OcrEngine.IsLanguageSupported(russian)) windows = OcrEngine.TryCreateFromLanguage(russian);
                if (windows == null) windows = OcrEngine.TryCreateFromUserProfileLanguages();
            }
            catch (Exception error) { throw new Failure("ocr_unavailable", "Windows OCR is unavailable. " + error.Message); }
            if (windows == null) throw new Failure("ocr_unavailable", "No Windows OCR language is installed.");
            language = windows.RecognizerLanguage.LanguageTag;
        }
        else if (requested == "tesseract")
        {
            var languages = (digits ? new[] { "eng" } : new[] { "rus", "eng" }).Where(lang =>
                File.Exists(Path.Combine(Path.GetDirectoryName(exe), "tessdata", lang + ".traineddata"))).ToArray();
            if (!File.Exists(exe) || languages.Length == 0)
                throw new Failure("ocr_unavailable", "Bundled Tesseract or its recognition languages are missing.");
            language = String.Join("+", languages);
        }
        else throw new Failure("invalid_engine", "Unknown OCR engine.");

        string folder = Path.Combine(Path.GetTempPath(), "tflex-ocr-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(folder);
        try
        {
            int grid = tiled ? 3 : 1;
            int width = image.Width, height = image.Height;
            var regions = new object[grid * grid];
            Action<int> readRegion = index =>
            {
                int row = index / grid, col = index % grid;
                string file = Path.Combine(folder, "tile-" + index + ".png");
                int x = (int)Math.Floor(Math.Max(0, col - .24) * width / grid);
                int y = (int)Math.Floor(Math.Max(0, row - .24) * height / grid);
                int w = (int)Math.Ceiling(Math.Min(grid, col + 1.24) * width / grid) - x;
                int h = (int)Math.Ceiling(Math.Min(grid, row + 1.24) * height / grid) - y;
                if (w <= 0 || h <= 0) return;
                int padding = digits ? 26 : 0;
                double pixelLimit = windows == null ? 2600 - 2 * padding : (double)OcrEngine.MaxImageDimension;
                double scale = Math.Min(digits ? 6 : focused ? 4 : tiled ? 2.5 : 1, pixelLimit / Math.Max(w, h));
                int pw = Math.Max(1, (int)Math.Floor(w * scale)), ph = Math.Max(1, (int)Math.Floor(h * scale));
                var words = new List<object>();
                using (var baseTile = new Bitmap(pw, ph, PixelFormat.Format24bppRgb))
                {
                    using (var graphics = Graphics.FromImage(baseTile))
                    using (var attributes = new ImageAttributes())
                    {
                        graphics.Clear(Color.White);
                        graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        if (tiled || focused) attributes.SetColorMatrix(new ColorMatrix { Matrix00 = 1.6f, Matrix11 = 1.6f,
                            Matrix22 = 1.6f, Matrix40 = -.35f, Matrix41 = -.35f, Matrix42 = -.35f });
                        // GDI+ access to the source bitmap stays serial. Encoding and OCR use each tile's own resources.
                        lock (image)
                            graphics.DrawImage(image, new Rectangle(0, 0, pw, ph), x, y, w, h, GraphicsUnit.Pixel, attributes);
                    }
                    int[] angles = tiled || focused ? new[] { 0, 90, 270 } : new[] { 0 };
                    if (digits)
                    {
                        if (w > h) angles = new[] { 0 };
                        else if (h > w) angles = new[] { 90, 270, 0 };
                    }
                    foreach (int angle in angles)
                    {
                        using (var rotated = new Bitmap(baseTile))
                        {
                            if (angle == 90) rotated.RotateFlip(RotateFlipType.Rotate90FlipNone);
                            if (angle == 270) rotated.RotateFlip(RotateFlipType.Rotate270FlipNone);
                            SaveOcrTile(rotated, file, padding);
                        }
                        var observed = windows == null ? TesseractWords(exe, language, file, digits || (focused && Math.Max(w,h) <= 96), digits) : WindowsWords(windows, file);
                        foreach (var word in observed)
                        {
                            double a = word.Box[0], b = word.Box[1], ww = word.Box[2], hh = word.Box[3];
                            if (padding > 0)
                            {
                                a -= padding;
                                b -= padding;
                                double right = Math.Min(angle == 0 ? pw : ph, a + ww);
                                double bottom = Math.Min(angle == 0 ? ph : pw, b + hh);
                                a = Math.Max(0, a);
                                b = Math.Max(0, b);
                                ww = right - a;
                                hh = bottom - b;
                                if (ww <= 0 || hh <= 0) continue;
                            }
                            if (angle == 90) { double v = a; a = b; b = ph - v - ww; double t = ww; ww = hh; hh = t; }
                            if (angle == 270) { double v = a; a = pw - b - hh; b = v; double t = ww; ww = hh; hh = t; }
                            words.Add(new { text = word.Text, angle,
                                box = new[] { x + a * w / pw, y + b * h / ph, ww * w / pw, hh * h / ph } });
                        }
                    }
                }
                regions[index] = new { id = "r" + row + "-" + col, box = new[] { x, y, w, h }, words };
            };
            if (tiled && windows == null && Environment.ProcessorCount > 1)
            {
                try
                {
                    Parallel.For(0, regions.Length,
                        new ParallelOptions { MaxDegreeOfParallelism = Math.Min(Environment.ProcessorCount, 3) },
                        readRegion);
                }
                catch (AggregateException failure)
                {
                    throw failure.Flatten().InnerExceptions[0];
                }
            }
            else
            {
                for (int index = 0; index < regions.Length; index++)
                    readRegion(index);
            }
            return new { width, height, language, engine = requested,
                regions = regions.Where(region => region != null).ToArray() };
        }
        finally
        {
            foreach (string file in Directory.EnumerateFiles(folder, "tile-*.png"))
                File.Delete(file);
            Directory.Delete(folder);
        }
    }
}
