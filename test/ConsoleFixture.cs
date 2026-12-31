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
