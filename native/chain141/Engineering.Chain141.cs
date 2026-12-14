using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using TFlex.Model;
using TFlex.Model.Model2D;

namespace TflexCodexBridge {
  public sealed partial class Engineering {
    const string Chain141PagePrefix = "Chain141-";
    const double Chain141Tolerance = 0.001;

    static string Chain141Path(Dictionary<string,object> args, string key) {
      string root = Environment.GetEnvironmentVariable("TFLEX_CHAIN141_ROOT");
      string input = S(args, key);
      if(String.IsNullOrEmpty(root) || !Directory.Exists(root) ||
         String.IsNullOrEmpty(input) || !Path.IsPathRooted(input))
        throw new ArgumentException("CHAIN141_LAB_DIRECTORY_REQUIRED");
      root = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
      string path = Path.GetFullPath(input);
      if(!String.Equals(root, Path.GetDirectoryName(path), StringComparison.OrdinalIgnoreCase) ||
         !String.Equals(Path.GetExtension(path), ".grb", StringComparison.OrdinalIgnoreCase))
        throw new ArgumentException("CHAIN141_GRB_IN_LAB_DIRECTORY_REQUIRED");
      if(File.Exists(path) && (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
        throw new ArgumentException("CHAIN141_REPARSE_POINT_FORBIDDEN");
      return path;
    }

    static Dictionary<string,object>[] Chain141Rows(Dictionary<string,object> input, string key) {
      object entries;
      if(input == null || !input.TryGetValue(key, out entries) || !(entries is IList))
        throw new ArgumentException("CHAIN141_LIST_REQUIRED: " + key);
      var rows = ((IList)entries).Cast<object>().Select(row => row as Dictionary<string,object>).ToArray();
      if(rows.Any(row => row == null)) throw new ArgumentException("CHAIN141_ROW_REQUIRED: " + key);
      return rows;
    }

    static string Chain141Ref(ModelObject item) {
      return item.ObjectId.ToString();
    }

    static void Chain141End(Document document, ref bool editing) {
      var result = document.EndChanges();
      editing = false;
      if(result.ToString() != "OK") throw new InvalidOperationException("CHAIN141_APPLY_FAILED: " + result);
    }

    static void Chain141Save(Document document, string path) {
      if(File.Exists(path) || !document.SaveAs(path) || !File.Exists(path))
        throw new IOException("CHAIN141_SAVE_FAILED");
    }

    static void Chain141Close(Document document) {
      if(document != null && !document.IsDisposed) {
        document.Close();
        if(!document.IsDisposed) throw new IOException("CHAIN141_CLOSE_FAILED");
      }
    }

    static string Chain141FileHash(string path) {
      using(var sha = System.Security.Cryptography.SHA256.Create())
      using(var input = File.OpenRead(path))
        return BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
    }

    static Dictionary<string,object> BuildChain141(Dictionary<string,object> args) {
      string path = Chain141Path(args, "path");
      if(File.Exists(path)) throw new IOException("CHAIN141_FILE_EXISTS");
      var plan = Obj(args, "plan");
      if(plan == null || S(plan, "unit") != "mm") throw new ArgumentException("CHAIN141_MM_PLAN_REQUIRED");
      var stations = Chain141Rows(plan, "stations");
      var dimensions = Chain141Rows(plan, "dimensions");
      var parameters = Chain141Rows(plan, "parameters");
      if(stations.Length < 3 || stations.Length > 16 || parameters.Length != stations.Length-1 ||
         dimensions.Length < stations.Length-1 || dimensions.Length > 32)
        throw new ArgumentException("CHAIN141_PLAN_CARDINALITY_INVALID");
      var ids = stations.Select(row => S(row, "id")).ToArray();
      var labels = dimensions.Select(row => S(row, "label_id")).ToArray();
      if(ids.Any(String.IsNullOrWhiteSpace) || ids.Distinct().Count() != ids.Length ||
         labels.Any(String.IsNullOrWhiteSpace) || labels.Distinct().Count() != labels.Length)
        throw new ArgumentException("CHAIN141_PLAN_IDS_INVALID");
      var offsets = stations.Select(row => N(row, "offset_mm", Double.NaN)).ToArray();
      if(!(Math.Abs(offsets[0]) <= Chain141Tolerance) || offsets.Last() > 100000)
        throw new ArgumentException("CHAIN141_ORIGIN_OR_TOTAL_INVALID");
      var distances = parameters.Select(row => N(row, "value_mm", Double.NaN)).ToArray();
      for(int i = 0; i < distances.Length; i++) {
        if(!(distances[i] > Chain141Tolerance &&
             Math.Abs(distances[i] - (offsets[i+1] - offsets[i])) <= Chain141Tolerance))
          throw new ArgumentException("CHAIN141_PLAN_STATION_STEP_INVALID");
      }
      var endpoints = dimensions.Select(row => new[] {Array.IndexOf(ids,S(row,"from_id")),Array.IndexOf(ids,S(row,"to_id"))}).ToArray();
      for(int i = 0; i < endpoints.Length; i++) {
        int from = endpoints[i][0], to = endpoints[i][1];
        if(from < 0 || to <= from ||
           !(Math.Abs(N(dimensions[i],"value_mm",Double.NaN) - (offsets[to]-offsets[from])) <= Chain141Tolerance))
          throw new ArgumentException("CHAIN141_PLAN_DIMENSION_INVALID: " + labels[i]);
      }
      var document = TFlex.Application.NewDocument(false, false);
      if(document == null) throw new InvalidOperationException("CHAIN141_NEW_DOCUMENT_FAILED");
      string documentId = Guid.NewGuid().ToString("N");
      bool editing = false;
      Dictionary<string,object>[] stationRefs, dimensionRefs;
      string[] variableNames;
      try {
        document.BeginChanges("Chain141 parametric dimension chain");
        editing = true;
        var page = new Page(document, PageType.Normal) {
          Name = Chain141PagePrefix + documentId, Scale = 1, Left = -20, Bottom = -38,
          Right = Math.Max(190, offsets.Last()+20), Top = 40
        };
        string prefix = "Chain" + documentId.Substring(0, 12);
        var steps = distances.Select((value,i) => new Variable(document, prefix+"P"+(i+1), value)).ToArray();
        variableNames = steps.Select(variable => variable.Name).ToArray();
        var nodes = new FreeNode[stations.Length];
        nodes[0] = new FreeNode(document, 0, 0) {Page=page}.CreateObject() as FreeNode;
        for(int i = 1; i < nodes.Length; i++) {
          var coordinate = new Variable(document, prefix+"X"+i, String.Join("+", variableNames.Take(i)));
          nodes[i] = new FreeNode(document, new Parameter(coordinate), 0) {Page=page}.CreateObject() as FreeNode;
        }
        if(nodes.Any(node => node == null)) throw new InvalidOperationException("CHAIN141_NODE_CREATE_FAILED");
        for(int i = 0; i < nodes.Length-1; i++) {
          var segment = new SegmentOutline(document,nodes[i],nodes[i+1]) {Page=page,Style=OutlineStyle.Thick};
          if(segment.CreateObject() == null) throw new InvalidOperationException("CHAIN141_SEGMENT_CREATE_FAILED");
        }
        var nativeDimensions = new LinearDimension[dimensions.Length];
        for(int i = 0; i < dimensions.Length; i++) {
          int from = endpoints[i][0], to = endpoints[i][1];
          var dimension = new LinearDimension(document) {Page=page,Units=DimensionLinearUnits.MetricComma};
          dimension.SetTwoNodes(nodes[from], nodes[to], DimensionAlignType.Horizontal);
          dimension.SetOffsets(null,to-from > 1 ? -20 : -8,null,0,null,0);
          nativeDimensions[i] = dimension.CreateObject() as LinearDimension;
        }
        if(nativeDimensions.Any(dimension => dimension == null)) throw new InvalidOperationException("CHAIN141_DIMENSION_CREATE_FAILED");
        Chain141End(document, ref editing);
        stationRefs = nodes.Select((node,i) => D("id",ids[i],"ref",Chain141Ref(node),
          "point_mm",new[]{node.AbsX,node.AbsY,0.0})).ToArray();
        dimensionRefs = nativeDimensions.Select((dimension,i) => D("label_id",labels[i],"ref",Chain141Ref(dimension),
          "from_id",ids[endpoints[i][0]],"to_id",ids[endpoints[i][1]])).ToArray();
        Chain141Save(document, path);
      } finally {
        if(editing) document.CancelChanges();
        Chain141Close(document);
      }
      return D("document_id",documentId,"path",path,"closed",true,"sha256",Chain141FileHash(path),
        "stations",stationRefs,"dimensions",dimensionRefs,"step_variable_names",variableNames);
    }

    static Document Chain141Open(string path) {
      if(!File.Exists(path) || new FileInfo(path).Length > 8*1024*1024)
        throw new IOException("CHAIN141_FILE_INVALID");
      if(TFlex.Application.Documents.Any(document => String.Equals(document.FileName,path,StringComparison.OrdinalIgnoreCase)))
        throw new IOException("CHAIN141_FILE_ALREADY_OPEN");
      var opened = TFlex.Application.OpenDocument(path);
      if(opened == null) throw new IOException("CHAIN141_OPEN_FAILED");
      return opened;
    }

    static Page Chain141Page(Document document, Dictionary<string,object> build) {
      string id;
      Guid parsed;
      if(build == null || !build.ContainsKey("document_id") || !Guid.TryParseExact(id=S(build,"document_id"),"N",out parsed))
        throw new ArgumentException("CHAIN141_DOCUMENT_ID_REQUIRED");
      var page = document.GetPages().SingleOrDefault(item => item.Name == Chain141PagePrefix+id);
      if(page == null) throw new InvalidDataException("CHAIN141_DOCUMENT_ID_MISMATCH");
      return page;
    }

    static bool Chain141OnPage(Object2D item, Page page) {
      return item.Page != null && item.Page.ObjectId.Equals(page.ObjectId);
    }

    static Dictionary<string,object> ReadChain141(Dictionary<string,object> args) {
      string path = Chain141Path(args, "path");
      var build = Obj(args, "build");
      var stationRefs = Chain141Rows(build, "stations").ToDictionary(row => S(row,"ref"),row => S(row,"id"));
      var dimensionRefs = Chain141Rows(build, "dimensions").ToDictionary(row => S(row,"ref"),row => S(row,"label_id"));
      var document = Chain141Open(path);
      try {
        var page = Chain141Page(document, build);
        var nodes = document.GetNodes().OfType<FreeNode>().Where(node => Chain141OnPage(node,page)).ToArray();
        var stations = nodes.Where(node => stationRefs.ContainsKey(Chain141Ref(node))).Select(node => D(
          "id",stationRefs[Chain141Ref(node)],"ref",Chain141Ref(node),"point_mm",new[]{node.AbsX,node.AbsY,0.0})).ToArray();
        var dimensions = document.GetDimensions().OfType<LinearDimension>()
          .Where(dimension => Chain141OnPage(dimension,page) && dimensionRefs.ContainsKey(Chain141Ref(dimension)))
          .Select(dimension => {
            var parents = dimension.Parents.Select(parent => parent.Object).OfType<Node>()
              .GroupBy(Chain141Ref).Select(group => group.First()).OrderBy(node => node.AbsX).ToArray();
            var refs = parents.Select(Chain141Ref).ToArray();
            string from = null, to = null;
            if(refs.Length == 2) {
              stationRefs.TryGetValue(refs[0],out from);
              stationRefs.TryGetValue(refs[1],out to);
            }
            return D("label_id",dimensionRefs[Chain141Ref(dimension)],"ref",Chain141Ref(dimension),
              "from_id",from,"to_id",to,"from_ref",refs.Length == 2 ? refs[0] : null,
              "to_ref",refs.Length == 2 ? refs[1] : null,"support_refs",refs,"value_mm",dimension.Value.Value);
          }).ToArray();
        return D("document_id",page.Name.Substring(Chain141PagePrefix.Length),"reopened",true,
          "path",path,"page_ref",Chain141Ref(page),"sha256",Chain141FileHash(path),"stations",stations,"dimensions",dimensions);
      } finally { Chain141Close(document); }
    }

    static Dictionary<string,object> MutateChain141(Dictionary<string,object> args) {
      string path = Chain141Path(args,"path"), output = Chain141Path(args,"output");
      string variant = S(args,"variant");
      if(variant != "missing" && variant != "foreign" && variant != "shift")
        throw new ArgumentException("CHAIN141_VARIANT_INVALID");
      if(File.Exists(output)) throw new IOException("CHAIN141_FILE_EXISTS");
      var build = Obj(args,"build");
      if(build == null || S(build,"sha256") != Chain141FileHash(path))
        throw new InvalidDataException("CHAIN141_PARENT_HASH_MISMATCH");
      var stationRefs = Chain141Rows(build,"stations");
      var dimensionRefs = Chain141Rows(build,"dimensions");
      var document = Chain141Open(path);
      bool editing = false;
      try {
        var page = Chain141Page(document,build);
        var nativeNodes = document.GetNodes().OfType<FreeNode>().Where(node => Chain141OnPage(node,page))
          .ToDictionary(Chain141Ref);
        var stations = stationRefs.Select(row => nativeNodes[S(row,"ref")]).ToArray();
        var nativeDimensions = document.GetDimensions().OfType<LinearDimension>()
          .Where(dimension => Chain141OnPage(dimension,page)).ToDictionary(Chain141Ref);
        document.BeginChanges("Chain141 " + variant);
        editing = true;
        if(variant == "missing") {
          var dependents = document.GetObjects().Where(item =>
            (item is LinearDimension || item is SegmentOutline) && item.DependsOn(stations[1])).ToList();
          dependents.Add(stations[1]);
          document.DeleteObjects(new ObjectArray(dependents),new DeleteOptions());
        } else if(variant == "foreign") {
          string id = S(stationRefs[1],"id");
          var target = dimensionRefs.First(row => S(row,"from_id") == id || S(row,"to_id") == id);
          var dimension = nativeDimensions[S(target,"ref")];
          var foreign = new FreeNode(document,stations[1].AbsX,stations[1].AbsY) {Page=page}.CreateObject() as FreeNode;
          if(foreign == null) throw new InvalidOperationException("CHAIN141_FOREIGN_NODE_CREATE_FAILED");
          var actual = dimension.Parents.Select(parent => parent.Object).OfType<Node>()
            .GroupBy(Chain141Ref).Select(group => group.First()).OrderBy(node => node.AbsX).ToArray();
          if(actual.Length != 2 || !actual.Any(node => node.ObjectId.Equals(stations[1].ObjectId)))
            throw new InvalidOperationException("CHAIN141_FOREIGN_ORIGINAL_PARENTS_INVALID");
          var altered = actual.Select(node => node.ObjectId.Equals(stations[1].ObjectId) ? foreign : node).ToArray();
          dimension.SetTwoNodes(altered[0],altered[1],DimensionAlignType.Horizontal);
          dimension.MarkChanged();
          dimension.Regenerate(false);
        } else {
          object value;
          var names = build.TryGetValue("step_variable_names",out value) ? value as IList : null;
          if(names == null || names.Count != stations.Length-1)
            throw new ArgumentException("CHAIN141_STEP_VARIABLES_REQUIRED");
          var first = document.FindVariable(Convert.ToString(names[0]));
          var second = document.FindVariable(Convert.ToString(names[1]));
          if(first == null || second == null || second.RealValue <= 5)
            throw new InvalidOperationException("CHAIN141_SHIFT_PARAMETERS_INVALID");
          first.RealValue += 5;
          second.RealValue -= 5;
        }
        Chain141End(document,ref editing);
        Chain141Save(document,output);
      } finally {
        if(editing) document.CancelChanges();
        Chain141Close(document);
      }
      return D("variant",variant,"path",output,"closed",true,"sha256",Chain141FileHash(output));
    }
  }
}
