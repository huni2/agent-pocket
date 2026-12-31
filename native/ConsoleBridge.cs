using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Management;
using System.Text.RegularExpressions;

// One request per process. Never reads input from, resizes, or kills the target.
public class ConsoleBridge {
    [StructLayout(LayoutKind.Sequential)] public struct Coord { public short X, Y; public Coord(short x, short y) { X=x; Y=y; } }
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public short Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct BufferInfo { public Coord Size, Cursor; public ushort Attributes; public Rect Window; public Coord MaxSize; }
    [StructLayout(LayoutKind.Explicit, CharSet=CharSet.Unicode, Size=20)] public struct InputRecord {
        [FieldOffset(0)] public ushort Type;
        [FieldOffset(4)] public int Down;
        [FieldOffset(8)] public ushort Repeat;
        [FieldOffset(10)] public ushort VirtualKey;
        [FieldOffset(12)] public ushort Scan;
        [FieldOffset(14)] public char Character;
        [FieldOffset(16)] public uint Control;
    }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct StartupInfo {
        public int cb; public string reserved, desktop, title;
        public int x,y,xSize,ySize,xCount,yCount,fill,flags; public short show, reserved2;
        public IntPtr reservedPtr, stdin, stdout, stderr;
    }
    [StructLayout(LayoutKind.Sequential)] public struct ProcessInfo { public IntPtr process, thread; public uint pid, tid; }
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool AttachConsole(uint pid);
    [DllImport("kernel32.dll")] static extern bool FreeConsole();
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern IntPtr CreateFileW(string name,uint access,uint share,IntPtr security,uint creation,uint flags,IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetConsoleScreenBufferInfo(IntPtr handle,out BufferInfo info);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetConsoleMode(IntPtr handle,out uint mode);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetNumberOfConsoleInputEvents(IntPtr handle,out uint count);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool ReadConsoleOutputCharacterW(IntPtr handle,[Out,MarshalAs(UnmanagedType.LPArray,ArraySubType=UnmanagedType.U2)] char[] text,uint length,Coord start,out uint read);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool WriteConsoleInputW(IntPtr handle,InputRecord[] records,uint count,out uint written);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll")] static extern bool SetConsoleCtrlHandler(IntPtr handler,bool add);
    [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool CreateProcessW(string application,StringBuilder command,IntPtr processAttrs,IntPtr threadAttrs,bool inherit,uint flags,IntPtr env,string cwd,ref StartupInfo startup,out ProcessInfo info);
    static JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength=2097152 };
    static string Str(Dictionary<string,object> req,string key) { return req.ContainsKey(key) ? Convert.ToString(req[key]) : ""; }
    static void Check(bool ok,string operation) { if(!ok) throw new Exception(operation+" (Windows "+Marshal.GetLastWin32Error()+")"); }
    static IntPtr Open(string name,uint access) { IntPtr h=CreateFileW(name,access,3,IntPtr.Zero,3,0,IntPtr.Zero); if(h==new IntPtr(-1)) Check(false,"Open console"); return h; }
    static Process Validate(Dictionary<string,object> req) {
        Process p=Process.GetProcessById(Convert.ToInt32(req["pid"]));
        if(p.HasExited || p.StartTime.ToUniversalTime().Ticks.ToString()!=Str(req,"identity")) { p.Dispose(); throw new Exception("The target process has changed. Connect again."); }
        return p;
    }
    static bool IsInteractive(Process p) {
        try {
            using(var info=new ManagementObject("Win32_Process.Handle='"+p.Id+"'")) {
                info.Get(); string command=Convert.ToString(info["CommandLine"]);
                if(string.IsNullOrEmpty(command)) return false;
                string background=p.ProcessName=="codex" ? @"(?:^|\s)(app-server|exec|proxy|mcp-server|daemon|review)(?:\s|$)" : @"(?:^|\s)(--print|-p|--output-format)(?:\s|=|$)";
                return !Regex.IsMatch(command,background,RegexOptions.IgnoreCase);
            }
        } catch { return false; }
    }
    static string Screen() {
        IntPtr h=Open("CONOUT$",0x80000000);
        try {
            BufferInfo info; Check(GetConsoleScreenBufferInfo(h,out info),"Read console size");
            var lines=new List<string>();
            int bottom=Math.Min(info.Size.Y-1,info.Window.Bottom);
            int top=Math.Max(info.Window.Top,bottom-119);
            for(int y=top;y<=bottom;y++) {
                var row=new char[info.Size.X]; uint read;
                Check(ReadConsoleOutputCharacterW(h,row,(uint)info.Size.X,new Coord(0,(short)y),out read),"Read console text");
                lines.Add(new string(row,0,(int)read).Replace('\0',' ').TrimEnd());
            }
            return string.Join("\n",lines.ToArray()).TrimEnd();
        } finally { CloseHandle(h); }
    }
    static void Key(List<InputRecord> events,char c,ushort vk,uint control) {
        events.Add(new InputRecord {Type=1,Down=1,Repeat=1,VirtualKey=vk,Character=c,Control=control});
        events.Add(new InputRecord {Type=1,Down=0,Repeat=1,VirtualKey=vk,Character=c,Control=control});
    }
    static void Send(Dictionary<string,object> req) {
        var events=new List<InputRecord>(); string op=Str(req,"op");
        if(op=="write") {
            string text=Str(req,"text");
            if(text.Length==0 || text.Length>8000 || text.IndexOf('\x1b')>=0 || text.IndexOf('\0')>=0) throw new Exception("Invalid message");
            bool multiline=text.Contains("\n") || text.Contains("\r");
            if(multiline) foreach(char c in "\x1b[200~") Key(events,c,0,0);
            foreach(char c in text.Replace("\r\n","\n").Replace('\r','\n')) Key(events,c,0,0);
            if(multiline) foreach(char c in "\x1b[201~") Key(events,c,0,0);
            // Submit is a separate input after the paste has been consumed and settled.
        } else if(op=="choice") {
            int delta=Convert.ToInt32(req["delta"]);
            if(Math.Abs(delta)>20) throw new Exception("Invalid choice");
            for(int i=0;i<Math.Abs(delta);i++) Key(events,'\0',(ushort)(delta>0?40:38),0);
            Key(events,'\r',13,0);
        } else {
            string key=Str(req,"key");
            if(key=="enter") Key(events,'\r',13,0);
            else if(key=="escape") Key(events,'\x1b',27,0);
            else if(key=="up") Key(events,'\0',38,0);
            else if(key=="down") Key(events,'\0',40,0);
            else if(key=="tab") Key(events,'\t',9,0);
            else if(key=="interrupt") Key(events,'\x03',67,8);
            else throw new Exception("Unknown key");
        }
        IntPtr h=Open("CONIN$",0xC0000000);
        try {
            WriteEvents(h,events);
            if(op=="write") {
                var timer=Stopwatch.StartNew();long quietSince=-1;
                while(true) {
                    uint pending;Check(GetNumberOfConsoleInputEvents(h,out pending),"Check input consumption");
                    if(pending==0) {if(quietSince<0)quietSince=timer.ElapsedMilliseconds;if(timer.ElapsedMilliseconds-quietSince>=350)break;}
                    else quietSince=-1;
                    if(timer.ElapsedMilliseconds>4000)throw new Exception("Text was queued but submit was not sent: terminal input did not settle. Review the terminal before continuing.");
                    System.Threading.Thread.Sleep(20);
                }
                Validate(req).Dispose();var submit=new List<InputRecord>();Key(submit,'\r',13,0);WriteEvents(h,submit);
            }
        }
        finally { CloseHandle(h); }
    }
    static void WriteEvents(IntPtr h,List<InputRecord> events) {
        uint written;Check(WriteConsoleInputW(h,events.ToArray(),(uint)events.Count,out written),"Send input");
        if(written!=events.Count)throw new Exception("Only part of the input was delivered");
    }
    static object Run(Dictionary<string,object> req) {
        string op=Str(req,"op");
        if(op=="list") {
            var result=new List<object>();
            foreach(string name in new string[]{"codex","claude"}) foreach(Process p in Process.GetProcessesByName(name)) {
                try { result.Add(new {pid=p.Id,agent=name,identity=p.StartTime.ToUniversalTime().Ticks.ToString(),startedAt=p.StartTime.ToUniversalTime().ToString("o"),interactive=IsInteractive(p)}); } catch {} finally {p.Dispose();}
            }
            return result;
        }
        if(op=="launch") {
            string executable=Str(req,"executable"), cwd=Str(req,"cwd");
            if(!Path.IsPathRooted(executable) || !File.Exists(executable) || !Directory.Exists(cwd)) throw new Exception("Invalid executable or project folder");
            var startup=new StartupInfo(); startup.cb=Marshal.SizeOf(startup); startup.flags=1; startup.show=0;
            ProcessInfo created;
            Check(CreateProcessW(executable,new StringBuilder("\""+executable+"\""+(Str(req,"arguments").Length>0?" "+Str(req,"arguments"):"")),IntPtr.Zero,IntPtr.Zero,false,0x00000010,IntPtr.Zero,cwd,ref startup,out created),"Start terminal");
            CloseHandle(created.thread); CloseHandle(created.process);
            using(Process p=Process.GetProcessById((int)created.pid)) return new {pid=p.Id,identity=p.StartTime.ToUniversalTime().Ticks.ToString()};
        }
        using(Process target=Validate(req)) {
            FreeConsole(); Check(AttachConsole((uint)target.Id),"Attach to console");
            SetConsoleCtrlHandler(IntPtr.Zero,true);
            try {
                string screen=Screen();
                if(op=="probe") {
                    IntPtr input=Open("CONIN$",0xC0000000);
                    try { uint mode; Check(GetConsoleMode(input,out mode),"Read input mode"); return new {inputReady=true,inputMode=mode,pid=target.Id}; }
                    finally { CloseHandle(input); }
                }
                if(op!="snapshot") {
                    if(!req.ContainsKey("expectedScreen") || Str(req,"expectedScreen")!=screen) throw new Exception("STALE_SCREEN: The terminal changed. Review it again before responding.");
                    Validate(req).Dispose(); Send(req);
                }
                return new {text=screen,pid=target.Id};
            } finally { FreeConsole(); }
        }
    }
    public static int Main() {
        var output=new StreamWriter(Console.OpenStandardOutput(),new UTF8Encoding(false)); output.AutoFlush=true;
        var input=new StreamReader(Console.OpenStandardInput(),Encoding.UTF8);
        try { var req=json.Deserialize<Dictionary<string,object>>(input.ReadLine()); output.WriteLine(json.Serialize(new {ok=true,result=Run(req)})); return 0; }
        catch(Exception error) { output.WriteLine(json.Serialize(new {ok=false,error=error.Message})); return 1; }
    }
}
