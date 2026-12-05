using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using TFlex.Model;
using TFlex.Model.Model2D;
using TFlex.Model.Model3D;
using TFlex.Model.Model3D.Geometry;

namespace TflexCodexBridge {
  internal static class CadApiCompatibility {
    internal const string MassPropertiesUnavailable = "CAD_API_MASS_PROPERTIES_UNAVAILABLE";
    // BaseBody.EvalMassProperty is documented in TFlexAPI.chm for newer CAD 17 builds.
    // Resolve the exact signature without a CLR member reference in code shared with 17.1.20.
    static readonly MethodInfo MassProperties = typeof(BaseBody).GetMethod("EvalMassProperty",
      BindingFlags.Public | BindingFlags.Static, null, new[] { typeof(ICollection<BaseBody>), typeof(LCS) }, null);
    static readonly PropertyInfo MassVolume = MassProperties == null ? null : MassProperties.ReturnType.GetProperty("Volume");
    static readonly PropertyInfo MassArea = MassProperties == null ? null : MassProperties.ReturnType.GetProperty("Area");

    internal static bool HasMassProperties {
      get { return MassVolume != null && MassArea != null; }
    }

    internal static double? VolumeMm3(ICollection<BaseBody> bodies) {
      return ReadMassProperty(bodies, MassVolume, 1e9);
    }

    internal static double? AreaMm2(ICollection<BaseBody> bodies) {
      return ReadMassProperty(bodies, MassArea, 1e6);
    }

    internal static double RequireVolumeMm3(ICollection<BaseBody> bodies) {
      var value = VolumeMm3(bodies);
      if (!value.HasValue) throw new NotSupportedException(MassPropertiesUnavailable);
      return value.Value;
    }

    static double? ReadMassProperty(ICollection<BaseBody> bodies, PropertyInfo property, double unitScale) {
      if (property == null) return null;
      var properties = MassProperties.Invoke(null, new object[] { bodies, null });
      return (double)property.GetValue(properties, null) * unitScale;
    }

    // TFlexAPI.xml: Fragment.GetVariables(includeInternal). The false selector supplies exterior variables on 17.1.20.
    static readonly PropertyInfo FragmentExternal = typeof(FragmentVariableValue).GetProperty("IsExternal");
    internal static bool IsExternal(Fragment fragment, FragmentVariableValue variable) {
      if (FragmentExternal != null) return (bool)FragmentExternal.GetValue(variable, null);
      return fragment.GetVariables(false).Any(candidate => candidate.Name == variable.Name);
    }

    // TFlexAPI.xml: Dimension.SetArrowNodeAttachObject(DimensionNodeType, Node).
    static readonly Type ArrowNodeType = typeof(Dimension).Assembly.GetType("TFlex.Model.Model2D.DimensionNodeType");
    static readonly MethodInfo SetArrowNode = ArrowNodeType == null ? null :
      typeof(Dimension).GetMethod("SetArrowNodeAttachObject", new[] { ArrowNodeType, typeof(Node) });

    internal static bool HasDiameterArrowAttachment {
      get { return SetArrowNode != null; }
    }

    internal static void RequireDiameterArrowAttachment() {
      if (!HasDiameterArrowAttachment) throw new NotSupportedException("CAD_API_DIAMETER_ARROW_ATTACHMENT_UNAVAILABLE");
    }

    internal static void AttachDiameterArrow(CircularDimension dimension, FreeNode node) {
      RequireDiameterArrowAttachment();
      SetArrowNode.Invoke(dimension, new[] { Enum.Parse(ArrowNodeType, "ToNominal"), (object)node });
    }
  }
}
