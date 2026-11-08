"""Embed Tk as a right-side Win32 child of the launching KOMPAS window."""
import ctypes
from ctypes import wintypes as W


class DockPanel:
    def __init__(self, app, target):
        self.app, self.target = app, target
        self.collapsed = False
        self.user = ctypes.WinDLL('user32',use_last_error=True)
        u = self.user
        self.callback_type = ctypes.WINFUNCTYPE(W.BOOL,W.HWND,W.LPARAM)
        u.EnumWindows.argtypes = [self.callback_type,W.LPARAM]
        u.EnumChildWindows.argtypes = [W.HWND,self.callback_type,W.LPARAM]
        u.GetWindowThreadProcessId.argtypes = [W.HWND,ctypes.POINTER(W.DWORD)]
        u.IsWindowVisible.argtypes = [W.HWND]
        u.IsWindow.argtypes = [W.HWND]
        u.GetClassNameW.argtypes = [W.HWND,W.LPWSTR,ctypes.c_int]
        u.GetWindowTextLengthW.argtypes = [W.HWND]
        u.GetWindowTextW.argtypes = [W.HWND,W.LPWSTR,ctypes.c_int]
        u.GetClientRect.argtypes = [W.HWND,ctypes.POINTER(W.RECT)]
        u.GetParent.argtypes = [W.HWND]; u.GetParent.restype = W.HWND
        u.SetParent.argtypes = [W.HWND,W.HWND]; u.SetParent.restype = W.HWND
        u.GetWindowLongPtrW.argtypes = [W.HWND,ctypes.c_int]; u.GetWindowLongPtrW.restype = ctypes.c_ssize_t
        u.SetWindowLongPtrW.argtypes = [W.HWND,ctypes.c_int,ctypes.c_ssize_t]; u.SetWindowLongPtrW.restype = ctypes.c_ssize_t
        u.SetWindowPos.argtypes = [W.HWND,W.HWND,ctypes.c_int,ctypes.c_int,ctypes.c_int,ctypes.c_int,W.UINT]
        windows = []
        def collect(hwnd, _):
            pid = W.DWORD(); u.GetWindowThreadProcessId(hwnd,ctypes.byref(pid))
            if pid.value == target.pid and u.IsWindowVisible(hwnd):
                length = u.GetWindowTextLengthW(hwnd)
                title = ctypes.create_unicode_buffer(length+1); u.GetWindowTextW(hwnd,title,length+1)
                rect = W.RECT(); u.GetClientRect(hwnd,ctypes.byref(rect))
                windows.append((('КОМПАС' in title.value.upper() or 'KOMPAS' in title.value.upper()),
                    rect.right*rect.bottom, hwnd))
            return True
        u.EnumWindows(self.callback_type(collect),0)
        if not windows: raise RuntimeError('Главное окно целевого КОМПАС не найдено')
        self.main = max(windows)[2]
        self.parent = self.main
        def children(hwnd, _):
            name = ctypes.create_unicode_buffer(256); u.GetClassNameW(hwnd,name,256)
            if name.value.upper() == 'MDICLIENT': self.parent = hwnd
            return True
        u.EnumChildWindows(self.main,self.callback_type(children),0)
        app.update_idletasks()
        self.hwnd = u.GetParent(app.winfo_id()) or app.winfo_id()
        style = u.GetWindowLongPtrW(self.hwnd,-16)
        style = (style & ~0x80CF0000) | 0x40000000 | 0x02000000 # child, clip children
        ctypes.set_last_error(0)
        u.SetParent(self.hwnd,self.parent)
        if ctypes.get_last_error(): raise ctypes.WinError(ctypes.get_last_error())
        u.SetWindowLongPtrW(self.hwnd,-16,style)
        self.last = None
        self.layout()

    def toggle(self):
        self.collapsed = not self.collapsed
        self.last = None
        self.layout()

    def layout(self):
        if not self.target.alive() or not self.user.IsWindow(self.parent): return
        r = W.RECT(); self.user.GetClientRect(self.parent,ctypes.byref(r))
        width = min(500,max(320,r.right//3)) if not self.collapsed else 120
        width = min(width,max(1,r.right))
        top = min(96,max(0,r.bottom-38)) if self.parent == self.main else 32
        height = max(1,r.bottom-top) if not self.collapsed else 38
        rect = (max(0,r.right-width),top,width,height)
        # HWND_TOP without activation. Keep the panel above document MDI windows.
        if self.last == rect:return
        flags = 0x10|0x40
        self.user.SetWindowPos(self.hwnd,0,*rect,flags)
        self.last = rect
