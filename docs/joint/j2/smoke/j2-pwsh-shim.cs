using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

class J2PwshShim {
  const string Preamble = "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [System.Text.UTF8Encoding]::new($false); ";
  static readonly Regex Allowed = new Regex(@"^\s*python(?:\.exe)?\s+-m\s+unittest\s+(?:-v\s+)?public_tests\.py\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

  static int Fail(string message) {
    Console.Error.WriteLine("[j2-shim] " + message);
    return 126;
  }

  static bool Under(string path, string root) {
    path = Path.GetFullPath(path).TrimEnd('\\', '/');
    root = Path.GetFullPath(root).TrimEnd('\\', '/');
    return path.Equals(root, StringComparison.OrdinalIgnoreCase) || path.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
  }

  static int Main(string[] args) {
    int commandIndex = Array.IndexOf(args, "-Command");
    if (commandIndex < 0 || commandIndex + 1 >= args.Length) return Fail("missing -Command");
    string command = args[commandIndex + 1];
    if (command.StartsWith(Preamble, StringComparison.Ordinal)) command = command.Substring(Preamble.Length);
    command = command.Trim();
    if (!Allowed.IsMatch(command)) return Fail("only the public test command is permitted: python -m unittest public_tests.py");
    string workspace = Environment.GetEnvironmentVariable("J2_WORKSPACE_ROOT");
    if (String.IsNullOrEmpty(workspace)) return Fail("J2_WORKSPACE_ROOT is not set");
    string cwd = Directory.GetCurrentDirectory();
    if (!Under(cwd, workspace)) return Fail("working directory is outside the task workspace");
    string python = Environment.GetEnvironmentVariable("J2_SMOKE_PYTHON");
    if (String.IsNullOrEmpty(python)) python = "python";
    string guard = Environment.GetEnvironmentVariable("J2_SMOKE_GUARD");
    string deny = Environment.GetEnvironmentVariable("J2_DENY_ROOTS");
    var psi = new ProcessStartInfo();
    psi.FileName = python;
    psi.Arguments = "-X utf8 -m unittest -v public_tests.py";
    psi.WorkingDirectory = cwd;
    psi.UseShellExecute = false;
    psi.RedirectStandardOutput = true;
    psi.RedirectStandardError = true;
    psi.CreateNoWindow = true;
    psi.EnvironmentVariables.Clear();
    psi.EnvironmentVariables["SystemRoot"] = Environment.GetEnvironmentVariable("SystemRoot") ?? @"C:\Windows";
    psi.EnvironmentVariables["PATH"] = Environment.GetEnvironmentVariable("PATH") ?? @"C:\Windows\System32";
    psi.EnvironmentVariables["TEMP"] = Path.Combine(workspace, ".tmp");
    psi.EnvironmentVariables["TMP"] = Path.Combine(workspace, ".tmp");
    psi.EnvironmentVariables["PYTHONIOENCODING"] = "utf-8";
    psi.EnvironmentVariables["PYTHONDONTWRITEBYTECODE"] = "1";
    psi.EnvironmentVariables["J2_WORKSPACE_ROOT"] = workspace;
    if (!String.IsNullOrEmpty(guard)) psi.EnvironmentVariables["PYTHONPATH"] = guard;
    if (!String.IsNullOrEmpty(deny)) psi.EnvironmentVariables["J2_DENY_ROOTS"] = deny;
    Directory.CreateDirectory(Path.Combine(workspace, ".tmp"));
    var log = Environment.GetEnvironmentVariable("J2_SHIM_LOG");
    if (!String.IsNullOrEmpty(log)) { try { File.AppendAllText(log, DateTime.UtcNow.ToString("o") + " " + command + "\n"); } catch {} }
    try {
      using (var p = Process.Start(psi)) {
        var stdout = new StringBuilder();
        var stderr = new StringBuilder();
        p.OutputDataReceived += (s, e) => { if (e.Data != null) stdout.AppendLine(e.Data); };
        p.ErrorDataReceived += (s, e) => { if (e.Data != null) stderr.AppendLine(e.Data); };
        p.BeginOutputReadLine();
        p.BeginErrorReadLine();
        if (!p.WaitForExit(30000)) {
          try { p.Kill(); } catch {}
          Console.Error.Write(stderr.ToString());
          return Fail("public test command timed out");
        }
        p.WaitForExit();
        Console.Out.Write(stdout.ToString());
        Console.Error.Write(stderr.ToString());
        return p.ExitCode;
      }
    } catch (Exception ex) {
      return Fail("could not start python: " + ex.Message);
    }
  }
}
