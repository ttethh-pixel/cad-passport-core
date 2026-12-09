"""Arrange the bound T-FLEX window and chat on the same Windows monitor."""
import ctypes
from contextlib import contextmanager
from ctypes import wintypes as W


class MonitorInfo(ctypes.Structure):
    _fields_=[('size',W.DWORD),('monitor',W.RECT),('work',W.RECT),('flags',W.DWORD)]


class Placement(ctypes.Structure):
    _fields_=[('length',W.UINT),('flags',W.UINT),('show',W.UINT),
              ('minimum',W.POINT),('maximum',W.POINT),('normal',W.RECT)]


def split_work_area(area, chat_min=355, cad_min=640):
    left,top,right,bottom=area
    width=right-left
    chat_width=max(chat_min,round(width/4))
    if width-chat_width<cad_min or bottom-top<420:
        return None
    split=right-chat_width
    return (left,top,split,bottom),(split,top,right,bottom)


def outer_bounds_for_visible(target, outer, visible):
    return tuple(edge + raw - shown for edge,raw,shown in zip(target,outer,visible))


class SideBySide:
    def __init__(self):
        self.user=ctypes.WinDLL('user32',use_last_error=True)
        self.callback=ctypes.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
        signatures={
            'EnumWindows':([self.callback,W.LPARAM],W.BOOL),
            'GetAncestor':([W.HWND,W.UINT],W.HWND),
            'GetWindow':([W.HWND,W.UINT],W.HWND),
            'GetWindowThreadProcessId':([W.HWND,ctypes.POINTER(W.DWORD)],W.DWORD),
            'GetWindowRect':([W.HWND,ctypes.POINTER(W.RECT)],W.BOOL),
            'GetCursorPos':([ctypes.POINTER(W.POINT)],W.BOOL),
            'ReleaseCapture':([],W.BOOL),
            'PostMessageW':([W.HWND,W.UINT,W.WPARAM,W.LPARAM],W.BOOL),
            'IsWindow':([W.HWND],W.BOOL),
            'IsWindowVisible':([W.HWND],W.BOOL),
            'IsIconic':([W.HWND],W.BOOL),
            'IsZoomed':([W.HWND],W.BOOL),
            'MonitorFromWindow':([W.HWND,W.DWORD],W.HANDLE),
            'GetMonitorInfoW':([W.HANDLE,ctypes.POINTER(MonitorInfo)],W.BOOL),
            'GetWindowPlacement':([W.HWND,ctypes.POINTER(Placement)],W.BOOL),
            'SetWindowPlacement':([W.HWND,ctypes.POINTER(Placement)],W.BOOL),
            'SetWindowPos':([W.HWND,W.HWND,ctypes.c_int,ctypes.c_int,ctypes.c_int,ctypes.c_int,W.UINT],W.BOOL),
        }
        for name,(args,result) in signatures.items():
            function=getattr(self.user,name)
            function.argtypes=args
            function.restype=result
        self.set_dpi_context=getattr(self.user,'SetThreadDpiAwarenessContext',None)
        if self.set_dpi_context:
            self.set_dpi_context.argtypes=[ctypes.c_void_p]
            self.set_dpi_context.restype=ctypes.c_void_p
        self.dwm=ctypes.WinDLL('dwmapi',use_last_error=True)
        self.dwm.DwmGetWindowAttribute.argtypes=[W.HWND,W.DWORD,ctypes.c_void_p,W.DWORD]
        self.dwm.DwmGetWindowAttribute.restype=ctypes.c_long
        self.dwm.DwmFlush.restype=ctypes.c_long
        self.original=None
        self.applied=None
        self.cad=None
        self.target=None
        self.cad_thread=None

    @staticmethod
    def bounds(rectangle):
        return rectangle.left,rectangle.top,rectangle.right,rectangle.bottom

    def rect(self,hwnd):
        rectangle=W.RECT()
        return self.bounds(rectangle) if self.user.GetWindowRect(hwnd,ctypes.byref(rectangle)) else None

    @contextmanager
    def screen_pixels(self):
        previous=self.set_dpi_context(ctypes.c_void_p(-4)) if self.set_dpi_context else None
        try:
            yield bool(previous)
        finally:
            if previous:self.set_dpi_context(previous)

    def visible_rect(self,hwnd):
        rectangle=W.RECT()
        # DWMWA_EXTENDED_FRAME_BOUNDS is in physical screen coordinates.
        if self.dwm.DwmGetWindowAttribute(hwnd,9,ctypes.byref(rectangle),ctypes.sizeof(rectangle))==0:
            bounds=self.bounds(rectangle)
            if bounds[2]>bounds[0] and bounds[3]>bounds[1]:
                return bounds
        return None

    def position_visible(self,hwnd,box,physical):
        if not physical:
            return self.position(hwnd,box)
        for _ in range(2):
            outer=self.rect(hwnd)
            if not outer:return False
            visible=self.visible_rect(hwnd) or outer
            if not self.position(hwnd,outer_bounds_for_visible(box,outer,visible)):
                return False
            self.dwm.DwmFlush()
            visible=self.visible_rect(hwnd) or self.rect(hwnd)
            if visible==box:
                return True
        return bool(visible and all(abs(a-b)<=1 for a,b in zip(visible,box)))

    def owner(self,hwnd):
        pid=W.DWORD()
        thread=self.user.GetWindowThreadProcessId(hwnd,ctypes.byref(pid))
        return pid.value,thread

    def cad_window(self,target):
        candidates=[]
        def collect(hwnd,_unused):
            if (self.owner(hwnd)[0]==target.pid and self.user.IsWindowVisible(hwnd)
                    and not self.user.GetWindow(hwnd,4)):  # GW_OWNER excludes dialogs and tool windows.
                if rectangle:=self.rect(hwnd):
                    x,y,r,b=rectangle
                    if r-x>=320 and b-y>=200:
                        candidates.append(((r-x)*(b-y),hwnd))
            return True
        self.user.EnumWindows(self.callback(collect),0)
        return max(candidates)[1] if candidates else None

    def position(self,hwnd,box):
        x,y,r,b=box
        return bool(self.user.SetWindowPos(hwnd,None,x,y,r-x,b-y,0x14))  # Keep z-order and focus.

    def begin_chat_move(self,chat_id):
        hwnd=self.user.GetAncestor(chat_id,2)  # GA_ROOT
        cursor=W.POINT()
        if not hwnd or not self.user.GetCursorPos(ctypes.byref(cursor)):
            return False
        point=(cursor.x & 0xffff) | ((cursor.y & 0xffff) << 16)
        self.user.ReleaseCapture()
        return bool(self.user.PostMessageW(hwnd,0x00a1,2,point))  # WM_NCLBUTTONDOWN, HTCAPTION

    def arrange(self,target,chat_id,min_width):
        with self.screen_pixels() as physical:
            return self._arrange(target,chat_id,min_width,physical)

    def _arrange(self,target,chat_id,min_width,physical):
        if not target.alive() or self.applied:
            return False
        cad=self.cad_window(target)
        chat=self.user.GetAncestor(chat_id,2)
        if not (cad and chat) or self.user.IsIconic(cad):
            return False
        monitor=self.user.MonitorFromWindow(cad,2)
        info=MonitorInfo(size=ctypes.sizeof(MonitorInfo))
        if not self.user.GetMonitorInfoW(monitor,ctypes.byref(info)):
            return False
        split=split_work_area(self.bounds(info.work),chat_min=min_width)
        if not split:
            return False
        original=Placement(length=ctypes.sizeof(Placement))
        if not self.user.GetWindowPlacement(cad,ctypes.byref(original)):
            return False
        pid,thread=self.owner(cad)
        if not thread or pid!=target.pid or not target.alive():
            return False
        self.cad,self.target,self.original,self.cad_thread=cad,target,original,thread
        if self.user.IsZoomed(cad):
            normal=Placement.from_buffer_copy(original)
            normal.show=4  # SW_SHOWNOACTIVATE
            if not self.user.SetWindowPlacement(cad,ctypes.byref(normal)):
                self.clear()
                return False
        self.dwm.DwmFlush()
        cad_box,chat_box=split
        chat_before=self.rect(chat)
        if not chat_before or not self.position_visible(cad,cad_box,physical) or self.user.IsZoomed(cad):
            self.restore(force=True)
            return False
        if not self.position_visible(chat,chat_box,physical):
            self.position(chat,chat_before)
            self.restore(force=True)
            return False
        self.applied=self.rect(cad)
        cad_visible=(self.visible_rect(cad) if physical else None) or self.applied
        chat_visible=(self.visible_rect(chat) if physical else None) or self.rect(chat)
        if not cad_visible or not chat_visible or abs(cad_visible[2]-chat_visible[0])>1:
            self.position(chat,chat_before)
            self.restore(force=True)
            return False
        return True

    def clear(self):
        self.cad=self.target=self.original=self.applied=self.cad_thread=None

    def restore(self,force=False,*,async_placement=False):
        with self.screen_pixels():
            self._restore(force,async_placement)

    def _restore(self,force,async_placement):
        if (self.cad and self.target.alive() and self.user.IsWindow(self.cad)
                and self.owner(self.cad)==(self.target.pid,self.cad_thread)
                and (force or self.rect(self.cad)==self.applied and not self.user.IsIconic(self.cad)
                     and not self.user.IsZoomed(self.cad))):
            placement=Placement.from_buffer_copy(self.original)
            if async_placement:
                placement.flags |= 0x0004  # WPF_ASYNCWINDOWPLACEMENT
            self.user.SetWindowPlacement(self.cad,ctypes.byref(placement))
        self.clear()
