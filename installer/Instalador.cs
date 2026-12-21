// media downloader - instalador de 1 clique (com /define:HELPER: so o helper, aberto pela pagina de
// boas-vindas da extensao).
// Leva o pacote inteiro dentro de si (recurso "payload.zip"): extrai numa pasta temporaria e roda
// helper\setup.ps1, que copia tudo para %LOCALAPPDATA%\media-downloader, instala o helper e abre a
// janela que leva ao navegador. Sem o recurso (build de teste), baixa o pacote mais recente do GitHub.
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;

static class Instalador
{
    const string LatestZip = "https://github.com/luizgdsd/media-downloader/releases/latest/download/media-downloader.zip";

    static int Main(string[] args)
    {
        Console.Title = "media downloader - instalador";
        string tmp = Path.Combine(Path.GetTempPath(), "media-downloader-setup-" + Guid.NewGuid().ToString("N").Substring(0, 8));
        try
        {
            Directory.CreateDirectory(tmp);
            string zip = Path.Combine(tmp, "payload.zip");
            string local = Environment.GetEnvironmentVariable("MD_PACKAGE"); // testes: pacote local
            using (Stream res = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
            {
                if (!string.IsNullOrEmpty(local) && File.Exists(local)) File.Copy(local, zip, true);
                else if (res != null)
                {
                    using (FileStream f = File.Create(zip)) res.CopyTo(f);
                }
                else
                {
                    Console.WriteLine("  baixando a versao mais recente...");
                    ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
                    using (WebClient wc = new WebClient()) wc.DownloadFile(LatestZip, zip);
                }
            }
            ZipFile.ExtractToDirectory(zip, tmp);
            string setup = Path.Combine(tmp, "media-downloader", "helper", "setup.ps1");
            if (!File.Exists(setup)) throw new Exception("pacote incompleto (setup.ps1 nao encontrado)");

            string ps = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe");
            if (!File.Exists(ps)) ps = "powershell.exe";
#if HELPER
            const string extra = " -HelperOnly";
            Console.Title = "media downloader - helper";
#else
            const string extra = "";
#endif
            var psi = new ProcessStartInfo(ps, "-NoProfile -STA -ExecutionPolicy Bypass -File \"" + setup + "\"" + extra);
            psi.UseShellExecute = false; // mesma janela de console
            using (Process p = Process.Start(psi))
            {
                p.WaitForExit();
                return p.ExitCode;
            }
        }
        catch (Exception e)
        {
            Console.WriteLine();
            Console.WriteLine("  Algo deu errado: " + e.Message);
            Console.WriteLine("  Tente de novo; se continuar, mande um print desta janela.");
            Console.WriteLine();
            Console.WriteLine("  Enter para fechar");
            try { Console.ReadLine(); } catch { }
            return 1;
        }
        finally
        {
            try { Directory.Delete(tmp, true); } catch { }
        }
    }
}
