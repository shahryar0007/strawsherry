# Opens the Windows folder window and prints the chosen path as JSON, or null if cancelled.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FolderPicker {
    [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class Dialog { }
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IItem {
        void BindToHandler(); void GetParent();
        void GetDisplayName(uint form, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    }
    [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IDialog {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
        void SetOptions(uint options); void GetOptions(out uint options);
        void SetDefaultFolder(IItem item); void SetFolder(IItem item); void GetFolder(); void GetCurrentSelection();
        void SetFileName(); void GetFileName();
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void SetFileNameLabel(); void GetResult(out IItem item);
    }
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string path, IntPtr ctx, [MarshalAs(UnmanagedType.LPStruct)] Guid id, out IItem item);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    public static string Pick(string title, string start) {
        var d = (IDialog)new Dialog();
        uint o; d.GetOptions(out o); d.SetOptions(o | 0x20 | 0x40); // folders only, real file system only
        d.SetTitle(title); d.SetOkButtonLabel("Choose folder");
        if (!String.IsNullOrEmpty(start)) { IItem s; SHCreateItemFromParsingName(start, IntPtr.Zero, typeof(IItem).GUID, out s); d.SetFolder(s); }
        int hr = d.Show(GetForegroundWindow());
        if (hr == unchecked((int)0x800704C7)) return null; // cancelled
        Marshal.ThrowExceptionForHR(hr);
        IItem r; d.GetResult(out r); string p; r.GetDisplayName(0x80058000, out p); return p;
    }
}
'@
# Start in the nearest folder that exists
$start = $env:SHERRY_START
while ($start -and -not (Test-Path -LiteralPath $start -PathType Container)) { $start = Split-Path -LiteralPath $start -ErrorAction SilentlyContinue }
@{ path = [FolderPicker]::Pick($env:SHERRY_TITLE, $start) } | ConvertTo-Json -Compress
