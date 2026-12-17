$ErrorActionPreference = 'Stop'
try {
  Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class SkyTrackMouseMonitor {
  private delegate IntPtr HookProc(int code, IntPtr message, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] private struct MouseData {
    public int x, y;
    public uint mouseData, flags, time;
    public UIntPtr extraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] private struct Message {
    public IntPtr hwnd;
    public uint message;
    public UIntPtr wParam;
    public IntPtr lParam;
    public uint time;
    public int x, y;
    public uint privateData;
  }
  [DllImport("user32.dll", SetLastError=true)] private static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr module, uint thread);
  [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
  [DllImport("user32.dll")] private static extern int GetMessage(out Message message, IntPtr hwnd, uint min, uint max);
  [DllImport("user32.dll")] private static extern bool TranslateMessage(ref Message message);
  [DllImport("user32.dll")] private static extern IntPtr DispatchMessage(ref Message message);
  [DllImport("kernel32.dll", CharSet=CharSet.Auto)] private static extern IntPtr GetModuleHandle(string name);
  private static HookProc callback = OnMouse;
  private static long lastReport;
  private static IntPtr OnMouse(int code, IntPtr message, IntPtr data) {
    // WM_MOUSEMOVE only. Windows sets bit 0 for injected input.
    if (code >= 0 && message.ToInt64() == 0x0200) {
      MouseData input = (MouseData)Marshal.PtrToStructure(data, typeof(MouseData));
      if ((input.flags & 1) != 0) {
        long now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        if (now != lastReport) {
          lastReport = now;
          Console.WriteLine("injected");
          Console.Out.Flush();
        }
      }
    }
    return CallNextHookEx(IntPtr.Zero, code, message, data);
  }
  public static void Run() {
    // The parent owns the pipe. Exit if it closes, including after a crash.
    var lifetime = new System.Threading.Thread(() => {
      try { while (Console.ReadLine() != null) {} } finally { Environment.Exit(0); }
    });
    lifetime.IsBackground = true;
    lifetime.Start();
    IntPtr hook = SetWindowsHookEx(14, callback, GetModuleHandle(null), 0);
    if (hook == IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    try {
      Message message;
      int result;
      while ((result = GetMessage(out message, IntPtr.Zero, 0, 0)) > 0) {
        TranslateMessage(ref message);
        DispatchMessage(ref message);
      }
      if (result < 0) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    } finally { UnhookWindowsHookEx(hook); }
  }
}
'@
  [SkyTrackMouseMonitor]::Run()
} catch {
  [Console]::Error.WriteLine('Mouse input monitoring unavailable.')
  exit 1
}
