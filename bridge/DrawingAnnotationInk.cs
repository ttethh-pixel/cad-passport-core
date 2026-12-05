using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Linq;
using System.Runtime.InteropServices;
using TFlex.Model.Model2D;

namespace TflexCodexBridge {
  static class DrawingAnnotationInk {
    internal sealed class Mask {
      internal string Id;
      internal int[] Pixels;
    }

    // TFlexAPI.xml: Object2D.Draw; Graphics(IntPtr, Rectangle, TFlex.Drawing.Rectangle),
    // DeviceContext, BeginDraw/EndDraw and Graphics(Graphics, AffineMap).
    internal static Mask Read(Object2D annotation, DrawingView view, Bitmap bitmap, double[] bounds) {
      int width=bitmap.Width,height=bitmap.Height;
      var screen=new Rectangle(0,0,width,height);
      var world=new TFlex.Drawing.Rectangle(bounds[0],bounds[1],bounds[2],bounds[3]);
      using(var target=System.Drawing.Graphics.FromImage(bitmap)) {
        target.Clear(Color.White);
        var hdc=target.GetHdc();
        try {
          using(var graphics=new TFlex.Drawing.Graphics(IntPtr.Zero,screen,world)) {
            graphics.DeviceContext=hdc;
            try {
              graphics.BeginDraw();
              try {
                if(view==null)annotation.Draw(graphics);
                else using(var map=view.Transformation)
                  using(var transformed=new TFlex.Drawing.Graphics(graphics,map))
                    annotation.Draw(transformed);
              } finally {graphics.EndDraw();}
            } finally {graphics.DeviceContext=IntPtr.Zero;}
          }
        } finally {target.ReleaseHdc(hdc);}
      }
      var pixels=new List<int>();
      var data=bitmap.LockBits(screen,ImageLockMode.ReadOnly,PixelFormat.Format32bppRgb);
      try {
        var row=new int[width];
        for(int y=0;y<height;y++) {
          Marshal.Copy(IntPtr.Add(data.Scan0,y*data.Stride),row,0,width);
          AppendInkRow(row,y*width,pixels);
        }
      } finally {bitmap.UnlockBits(data);}
      return new Mask{Id=annotation.ObjectId.ToString(),Pixels=pixels.ToArray()};
    }

    internal static void AppendInkRow(int[] row,int offset,List<int> pixels) {
      const int white=0x00FFFFFF;
      int x=0;
      // Most of the sheet is background. Skip four white RGB pixels in one comparison.
      for(;x<=row.Length-4;x+=4) {
        int a=row[x],b=row[x+1],c=row[x+2],d=row[x+3];
        if((a&b&c&d&white)==white)continue;
        if((a&white)!=white)pixels.Add(offset+x);
        if((b&white)!=white)pixels.Add(offset+x+1);
        if((c&white)!=white)pixels.Add(offset+x+2);
        if((d&white)!=white)pixels.Add(offset+x+3);
      }
      for(;x<row.Length;x++)
        if((row[x]&white)!=white)pixels.Add(offset+x);
    }

    internal static int[] SharedPixels(Mask a,Mask b) {
      int i=0,j=0;
      var shared=new List<int>();
      while(i<a.Pixels.Length&&j<b.Pixels.Length) {
        if(a.Pixels[i]==b.Pixels[j]){shared.Add(a.Pixels[i]);i++;j++;}
        else if(a.Pixels[i]<b.Pixels[j])i++;
        else j++;
      }
      return shared.ToArray();
    }

    internal static string ContactKind(int[] pixels,int width) {
      if(pixels.Length<=2)return "point_contact";
      int first=pixels[0],last=pixels[pixels.Length-1];
      double x=first%width,y=first/width,dx=last%width-x,dy=last/width-y;
      double length=Math.Sqrt(dx*dx+dy*dy);
      return pixels.All(p=>Math.Abs(dx*(p/width-y)-dy*(p%width-x))/length<=1.01)
        ?"straight_contact":"nonlinear_overlap";
    }
  }
}
