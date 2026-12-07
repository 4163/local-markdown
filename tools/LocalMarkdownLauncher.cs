using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

class LocalMarkdownLauncher
{
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int MessageBoxW(IntPtr hWnd, string text, string caption, uint type);

    const uint MB_ICONERROR = 0x10;

    static void ShowError(string message)
    {
        MessageBoxW(IntPtr.Zero, message, "Local Markdown", MB_ICONERROR);
    }

    static string QuoteArg(string arg)
    {
        if (string.IsNullOrEmpty(arg))
        {
            return "\"\"";
        }
        bool needsQuotes = false;
        foreach (char c in arg)
        {
            if (char.IsWhiteSpace(c) || c == '"')
            {
                needsQuotes = true;
                break;
            }
        }
        if (!needsQuotes)
        {
            return arg;
        }
        StringBuilder sb = new StringBuilder();
        sb.Append('"');
        int backslashes = 0;
        foreach (char c in arg)
        {
            if (c == '\\')
            {
                backslashes++;
            }
            else if (c == '"')
            {
                sb.Append('\\', backslashes * 2 + 1);
                sb.Append('"');
                backslashes = 0;
            }
            else
            {
                if (backslashes > 0)
                {
                    sb.Append('\\', backslashes);
                    backslashes = 0;
                }
                sb.Append(c);
            }
        }
        if (backslashes > 0)
        {
            sb.Append('\\', backslashes * 2);
        }
        sb.Append('"');
        return sb.ToString();
    }

    static int Main(string[] args)
    {
        string rootDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        string electronExe = Path.Combine(rootDir, @"node_modules\electron\dist\electron.exe");
        string mainEntry = Path.Combine(rootDir, @"dist\main.js");

        if (!File.Exists(electronExe))
        {
            ShowError("Electron runtime not found at:\n" + electronExe + "\n\nRun \"npm install\" first.");
            return 1;
        }

        if (!File.Exists(mainEntry))
        {
            ShowError("Built app not found at:\n" + mainEntry + "\n\nRun \"npm run build\" first.");
            return 1;
        }

        string callerCwd = Environment.CurrentDirectory;
        StringBuilder argBuilder = new StringBuilder();
        argBuilder.Append(QuoteArg(rootDir));

        foreach (string rawArg in args)
        {
            if (string.IsNullOrEmpty(rawArg))
            {
                continue;
            }
            string resolved = rawArg;
            if (!rawArg.StartsWith("-") && !Path.IsPathRooted(rawArg))
            {
                string candidate = Path.GetFullPath(Path.Combine(callerCwd, rawArg));
                if (File.Exists(candidate))
                {
                    resolved = candidate;
                }
            }
            argBuilder.Append(' ').Append(QuoteArg(resolved));
        }

        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = electronExe;
        psi.Arguments = argBuilder.ToString();
        psi.WorkingDirectory = rootDir;
        psi.UseShellExecute = false;

        try
        {
            Process.Start(psi);
            return 0;
        }
        catch (Exception ex)
        {
            ShowError("Failed to launch Local Markdown:\n\n" + ex.Message);
            return 1;
        }
    }
}
