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
      var screen=new Rectangle(0,0,bitmap.Width,bitmap.Height);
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
        var row=new int[bitmap.Width];
        for(int y=0;y<bitmap.Height;y++) {
          Marshal.Copy(IntPtr.Add(data.Scan0,y*data.Stride),row,0,row.Length);
          for(int x=0;x<row.Length;x++)
            if((row[x]&0x00FFFFFF)!=0x00FFFFFF)pixels.Add(y*row.Length+x);
        }
      } finally {bitmap.UnlockBits(data);}
      return new Mask{Id=annotation.ObjectId.ToString(),Pixels=pixels.ToArray()};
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
