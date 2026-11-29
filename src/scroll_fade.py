"""Mouse-transparent Windows fade confined to the scrolling chat viewport."""
import ctypes as ct
from ctypes import wintypes as win
from functools import lru_cache
import struct
import sys

WS_EX_LAYERED = 0x80000
WS_EX_TRANSPARENT = 0x20
WS_CHILD = 0x40000000
SWP_SHOWWINDOW = 0x40
SWP_NOACTIVATE = 0x10
SWP_NOMOVE = 0x02
SWP_NOSIZE = 0x01
ULW_ALPHA = 0x02
AC_SRC_ALPHA = 0x01


class Blend(ct.Structure):
    _fields_ = [('operation', ct.c_ubyte), ('flags', ct.c_ubyte),
                ('opacity', ct.c_ubyte), ('alpha_format', ct.c_ubyte)]


@lru_cache(maxsize=1)
def windows():
    user = ct.WinDLL('user32', use_last_error=True)
    gdi = ct.WinDLL('gdi32', use_last_error=True)
    user.CreateWindowExW.argtypes = (win.DWORD, win.LPCWSTR, win.LPCWSTR, win.DWORD,
                                    ct.c_int, ct.c_int, ct.c_int, ct.c_int,
                                    win.HWND, win.HMENU, win.HINSTANCE, ct.c_void_p)
    user.CreateWindowExW.restype = win.HWND
    user.UpdateLayeredWindow.argtypes = (win.HWND, win.HDC, ct.POINTER(win.POINT),
                                       ct.POINTER(win.SIZE), win.HDC, ct.POINTER(win.POINT),
                                       win.COLORREF, ct.POINTER(Blend), win.DWORD)
    user.SetWindowPos.argtypes = (win.HWND, win.HWND, ct.c_int, ct.c_int, ct.c_int,
                                 ct.c_int, win.UINT)
    user.ShowWindow.argtypes = (win.HWND, ct.c_int)
    gdi.CreateCompatibleDC.argtypes = (win.HDC,)
    gdi.CreateCompatibleDC.restype = win.HDC
    gdi.CreateDIBSection.argtypes = (win.HDC, ct.c_void_p, win.UINT,
                                   ct.POINTER(ct.c_void_p), win.HANDLE, win.DWORD)
    gdi.CreateDIBSection.restype = win.HBITMAP
    gdi.SelectObject.argtypes = (win.HDC, win.HGDIOBJ)
    gdi.SelectObject.restype = win.HGDIOBJ
    gdi.DeleteObject.argtypes = (win.HGDIOBJ,)
    gdi.DeleteDC.argtypes = (win.HDC,)
    return user, gdi


def pixels(width, height, rgb):
    red, green, blue = rgb
    rows = []
    for y in range(height):
        position = y / (height - 1)
        opacity = 1 - position * position * (3 - 2 * position)
        pixel = bytes(round(channel * opacity) for channel in (blue, green, red, 255))
        rows.append(pixel * width)
    return b''.join(rows)


class ScrollFade:
    def __init__(self, canvas):
        self.canvas = canvas
        self.hwnd = None
        self.visible = False
        self.raster = None
        self.available = sys.platform == 'win32'

    def show(self, scrolled, rgb):
        if not self.available:
            return
        width, height = self.canvas.winfo_width(), self.canvas.winfo_height()
        depth = min(round(self.canvas.winfo_fpixels('0.44i')), height // 3)
        if not scrolled or not self.canvas.winfo_ismapped() or width < 2 or depth < 2:
            if self.visible:
                windows()[0].ShowWindow(self.hwnd, 0)
                self.visible = False
            return
        user, gdi = windows()
        if self.hwnd is None:
            # Layered and transparent to pointer input. The canvas owns the child window.
            self.hwnd = user.CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT, 'STATIC', None, WS_CHILD,
                                            0, 0, width, depth, self.canvas.winfo_id(),
                                            None, None, None)
            if not self.hwnd:
                self.available = False
                return
        raster = (width, depth, rgb)
        if self.raster != raster:
            if not self.render(user, gdi, *raster):
                user.ShowWindow(self.hwnd, 0)
                self.visible = self.available = False
                return
            self.raster = raster
        if not self.visible:
            # Raise above the transcript widgets without changing keyboard focus.
            flags = SWP_SHOWWINDOW | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE
            self.visible = bool(user.SetWindowPos(self.hwnd, None, 0, 0, 0, 0, flags))

    def render(self, user, gdi, width, height, rgb):
        dc = gdi.CreateCompatibleDC(None)
        if not dc:
            return False
        bits = ct.c_void_p()
        header = struct.pack('<IiiHHIIiiII', 40, width, -height, 1, 32, 0, 0, 0, 0, 0, 0)
        bitmap = gdi.CreateDIBSection(dc, header, 0, ct.byref(bits), None, 0)
        try:
            if not bitmap:
                return False
            previous = gdi.SelectObject(dc, bitmap)
            if not previous or previous == ct.c_void_p(-1).value:
                return False
            data = pixels(width, height, rgb)
            ct.memmove(bits, data, len(data))
            blend = Blend(0, 0, 255, AC_SRC_ALPHA)
            try:
                return bool(user.UpdateLayeredWindow(self.hwnd, None, None, ct.byref(win.SIZE(width, height)),
                                                     dc, ct.byref(win.POINT(0, 0)), 0,
                                                     ct.byref(blend), ULW_ALPHA))
            finally:
                gdi.SelectObject(dc, previous)
        finally:
            if bitmap:
                gdi.DeleteObject(bitmap)
            gdi.DeleteDC(dc)
