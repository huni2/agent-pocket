using System;
using System.Text;
using System.Runtime.InteropServices;
using System.IO;
public class ConsoleFixture {
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int value);
    [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetConsoleMode(IntPtr handle, uint mode);
    public static void Main(string[] args) {
        Console.OutputEncoding=new UTF8Encoding(false);
        Console.InputEncoding=new UTF8Encoding(false);
        if(args.Length>0 && args[0]=="--paste-stall") {
            Console.WriteLine("PASTE_STALL_READY");System.Threading.Thread.Sleep(5000);bool enter=false;
            while(Console.KeyAvailable)if(Console.ReadKey(true).Key==ConsoleKey.Enter)enter=true;
            Console.WriteLine(enter?"UNEXPECTED_SUBMIT_ENTER":"NO_SUBMIT_ENTER");System.Threading.Thread.Sleep(-1);return;
        }
        if(args.Length>0 && args[0].StartsWith("--paste-burst")) {
            Console.WriteLine("PASTE_BURST_READY");
            if(args[0]=="--paste-burst-slow") System.Threading.Thread.Sleep(700);
            var text=new StringBuilder();var timer=System.Diagnostics.Stopwatch.StartNew();long last=-1000;
            while(true) {
                ConsoleKeyInfo key=Console.ReadKey(true);long now=timer.ElapsedMilliseconds;
                if(key.Key==ConsoleKey.Enter) {
                    if(now-last<120) { Console.WriteLine("ENTER_AS_NEWLINE");text.Append('\n');last=now;continue; }
                    Console.WriteLine("received:"+text.ToString());break;
                }
                if(key.KeyChar!='\0') {text.Append(key.KeyChar);last=now;}
            }
            System.Threading.Thread.Sleep(-1);return;
        }
        if(args.Length>0 && args[0]=="--vt-question") {
            if(!SetConsoleMode(GetStdHandle(-10),0x0298)) throw new Exception("Unable to enable VT question input");
            var input=Console.OpenStandardInput(); int current=0;
            while(true) {
                Console.Clear();Console.WriteLine("VT_QUESTION_READY");
                Console.WriteLine((current==0?"> ":"  ")+"1. First choice");Console.WriteLine("    First choice description");
                Console.WriteLine((current==1?"> ":"  ")+"2. Second choice");
                Console.WriteLine((current==2?"> ":"  ")+"3. Other (type your own answer)");
                int b=input.ReadByte();if(b==13)break;
                if(b==27 && input.ReadByte()==91) { int direction=input.ReadByte();if(direction==66)current=Math.Min(2,current+1);if(direction==65)current=Math.Max(0,current-1); }
            }
            Console.Clear();Console.WriteLine("selected:"+(current==2?"other":"wrong"));Console.WriteLine("Type a message:");
            var data=new MemoryStream();while(true){int b=input.ReadByte();if(b<0||b==13)break;data.WriteByte((byte)b);}
            Console.WriteLine("received:"+Encoding.UTF8.GetString(data.ToArray()));System.Threading.Thread.Sleep(-1);return;
        }
        if(args.Length>0 && args[0]=="--vt") {
            if(!SetConsoleMode(GetStdHandle(-10), 0x0208)) throw new Exception("Unable to enable VT input");
            Console.WriteLine("VT_INPUT_READY");
            var bytes=new MemoryStream(); var input=Console.OpenStandardInput();
            while(true) { int b=input.ReadByte(); if(b<0 || b==13) break; bytes.WriteByte((byte)b); }
            Console.WriteLine("received:"+Encoding.UTF8.GetString(bytes.ToArray()));
            System.Threading.Thread.Sleep(-1); return;
        }
        bool question=args.Length>0 && args[0]=="--question";
        int selected=0;
        while(true) {
            Console.Clear();
            Console.WriteLine("POCKET_TEST_CONSOLE");
            Console.WriteLine("Choose an action to continue:");
            Console.WriteLine((question?"│ ":"")+(selected==0?"> ":"  ")+"1. Allow once");
            if(question) Console.WriteLine("│     First option description");
            Console.WriteLine((question?"│ ":"")+(selected==1?"> ":"  ")+"2. Deny");
            if(question) {
                Console.WriteLine("│     Second option description");
                Console.WriteLine("│ "+(selected==2?"> ":"  ")+"3. Other (type your own answer)");
            }
            ConsoleKeyInfo key=Console.ReadKey(true);
            if(key.Key==ConsoleKey.DownArrow) selected=Math.Min(question?2:1,selected+1);
            if(key.Key==ConsoleKey.UpArrow) selected=Math.Max(0,selected-1);
            if(key.Key==ConsoleKey.Enter) break;
        }
        Console.Clear();
        Console.WriteLine("selected:"+(selected==0?"allow":selected==1?"deny":"other"));
        Console.WriteLine("Type a message:");
        string line=Console.ReadLine();
        Console.WriteLine("received:"+line);
        Console.ReadLine();
    }
}
