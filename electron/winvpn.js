'use strict';
// L2TP and IKEv2 through the VPN built into Windows; no core of our own is needed for them.
// Windows makes the tunnel, sing-box sends its connections into the tunnel's adapter (by name), so
// the routing rules, the usage and "nothing leaves when the tunnel is gone" work as with any server.
// Nothing here needs administrator rights. User name, password and shared key go to PowerShell through
// its input, never on a command line other programs could read.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const NAME = 'Best app VPN'; // the connection in Windows' own list, there only while it is in use
const SYS32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const PS = path.join(SYS32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const RASDIAL = path.join(SYS32, 'rasdial.exe');
const PHONE_BOOK = path.join(process.env.APPDATA || '', 'Microsoft', 'Network', 'Connections', 'Pbk', 'rasphone.pbk');
const DIAL_MS = 40000; // Windows itself waits up to two minutes for a silent server
const WATCH_MS = 3000;
const AGAIN_MS = [1000, 5000, 10000, 20000, 30000];

// Windows ends a connection in its own time; a program that leaves before that can leave it half open.
const HANG_UP = `
  [DllImport("rasapi32.dll", CharSet = CharSet.Unicode)] static extern int RasHangUpW(IntPtr connection);
  [DllImport("rasapi32.dll", CharSet = CharSet.Unicode)] static extern int RasGetConnectStatusW(IntPtr connection, int[] status);
  static int HangUp(IntPtr connection) {
    int code = RasHangUpW(connection); var status = new int[256]; status[0] = 608;
    for (int i = 0; i < 200 && RasGetConnectStatusW(connection, status) == 0; i++) Thread.Sleep(50);
    return code;
  }`;

// Ends the connection and removes the entry. An entry in use stays, so this is repeated until it is gone.
const REMOVE = `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class BestRasEnd {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4)] struct Conn {
    public int size; public IntPtr handle;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] public string entry;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 17)] public string type;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 129)] public string device;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string book;
    public int subEntry; public Guid id; public int flags; public long luid; public Guid correlation;
  }
  [DllImport("rasapi32.dll", CharSet = CharSet.Unicode)] static extern int RasEnumConnectionsW([In, Out] Conn[] list, ref int size, out int count);
${HANG_UP}
  public static int Close(string entry) {
    int one = Marshal.SizeOf(typeof(Conn)), size = one * 32, count; var list = new Conn[32]; list[0].size = one;
    int code = RasEnumConnectionsW(list, ref size, out count);
    for (int i = 0; code == 0 && i < count; i++) if (list[i].entry == entry) code = HangUp(list[i].handle);
    return code;
  }
}
'@
for ($i = 0; $i -lt 30; $i++) {
  $code = [BestRasEnd]::Close('${NAME}')
  $entry = Get-VpnConnection -Name '${NAME}' -ErrorAction SilentlyContinue
  if (-not $entry) { break }
  if ($i) { Start-Sleep -Milliseconds 300 }
  $entry | Remove-VpnConnection -Force -ErrorAction SilentlyContinue
}`;

const READ = `
$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
$c = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())) | ConvertFrom-Json`;

// Windows refuses a default route (0.0.0.0/0) for such a connection; its two halves are the same thing.
const CREATE = `${READ}
Get-VpnConnection -Name '${NAME}' -ErrorAction SilentlyContinue | Remove-VpnConnection -Force
$o = @{ Name = '${NAME}'; ServerAddress = $c.address; SplitTunneling = $true; RememberCredential = $true; Force = $true; WarningAction = 'SilentlyContinue' }
if ($c.protocol -eq 'l2tp') { Add-VpnConnection @o -TunnelType L2tp -L2tpPsk $c.psk -AuthenticationMethod Chap, MSChapv2 -EncryptionLevel Optional }
else { Add-VpnConnection @o -TunnelType Ikev2 -AuthenticationMethod Eap -EncryptionLevel Required }
foreach ($half in '0.0.0.0/1', '128.0.0.0/1') { Add-VpnConnectionRoute -ConnectionName '${NAME}' -DestinationPrefix $half }`;

// rasdial cannot hand a login to the EAP method of IKEv2: it is stored for the connection first.
const SAVE_LOGIN = `
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class BestRas {
  [DllImport("rasapi32.dll", CharSet = CharSet.Unicode)] static extern uint RasGetCustomAuthDataW(string book, string entry, byte[] data, ref uint size);
  [DllImport("rasapi32.dll", CharSet = CharSet.Unicode)] static extern uint RasSetEapUserDataW(IntPtr token, string book, string entry, byte[] data, uint size);
  [DllImport("eappcfg.dll")] static extern uint EapHostPeerCredentialsXml2Blob(uint flags, IntPtr xml, uint size, byte[] method, out uint outSize, out IntPtr blob, [Out] byte[] type, out IntPtr error);
  static void Check(uint code, string what) { if (code != 0) throw new Exception(what + " " + code); }
  public static void Save(string entry, object xml) {
    uint n = 0; RasGetCustomAuthDataW(null, entry, null, ref n); var method = new byte[n]; Check(RasGetCustomAuthDataW(null, entry, method, ref n), "method");
    var node = new Guid("2933BF80-7B36-11D2-B20E-00C04F983E60"); IntPtr p; Marshal.QueryInterface(Marshal.GetIUnknownForObject(xml), ref node, out p);
    uint size; IntPtr blob, error; Check(EapHostPeerCredentialsXml2Blob(0, p, n, method, out size, out blob, new byte[16], out error), "eap");
    var data = new byte[size]; Marshal.Copy(blob, data, 0, (int)size); Check(RasSetEapUserDataW(IntPtr.Zero, null, entry, data, size), "eap login");
  }
}
'@
$user = [Security.SecurityElement]::Escape($c.username); $password = [Security.SecurityElement]::Escape($c.password)
$ms = 'http://www.microsoft.com/provisioning'
$xml = New-Object -ComObject Msxml2.DOMDocument.6.0; $xml.async = $false; $xml.preserveWhiteSpace = $true
if (-not $xml.loadXML("<EapHostUserCredentials xmlns='$ms/EapHostUserCredentials' xmlns:c='$ms/EapCommon' xmlns:baseEap='$ms/BaseEapMethodUserCredentials'><EapMethod><c:Type>26</c:Type><c:AuthorId>0</c:AuthorId></EapMethod><Credentials xmlns:b='$ms/BaseEapUserPropertiesV1' xmlns:m='$ms/MsChapV2UserPropertiesV1'><b:Eap><b:Type>26</b:Type><m:EapType><m:Username>$user</m:Username><m:Password>$password</m:Password><m:LogonDomain></m:LogonDomain></m:EapType></b:Eap></Credentials></EapHostUserCredentials>")) { throw 'login text' }
[BestRas]::Save('${NAME}', $xml)`;

// L2TP: what rasdial does, but rasdial takes the password only on its command line. It hangs up when
// its input ends: Windows goes on dialling for a minute or two when the dialling program is just stopped.
const DIAL_L2TP = `${READ}
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class BestRas {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode, Pack = 4)] struct Call {
    public int size;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] public string entry;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 129)] public string phone;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 129)] public string callback;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] public string user;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 257)] public string password;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 16)] public string domain;
    public int subEntry; public IntPtr callbackId;
  }
  delegate void Progress(uint message, int state, int error);
  [DllImport("rasapi32.dll", CharSet = CharSet.Unicode)] static extern int RasDialW(IntPtr extensions, string book, ref Call call, int kind, Progress progress, out IntPtr connection);${HANG_UP}
  public static int Dial(string entry, string user, string password) {
    var c = new Call { entry = entry, phone = "", callback = "", user = user, password = password, domain = "" }; c.size = Marshal.SizeOf(c);
    var done = new ManualResetEvent(false); int result = 0;
    Progress progress = (message, state, error) => { if (error != 0) { result = error; done.Set(); } else if (state == 0x2000) done.Set(); };
    IntPtr connection; int code = RasDialW(IntPtr.Zero, null, ref c, 0, progress, out connection);
    if (code == 0) {
      new Thread(() => { Console.In.Read(); result = 1; done.Set(); }) { IsBackground = true }.Start();
      done.WaitOne(); code = result;
    }
    if (code != 0 && connection != IntPtr.Zero) HangUp(connection);
    GC.KeepAlive(progress);
    return code;
  }
}
'@
exit [BestRas]::Dial('${NAME}', $c.username, $c.password)`;

// Windows offers old ciphers for IKEv2 unless told otherwise; many servers of today refuse them.
const STRONGER = `Set-VpnConnectionIPsecConfiguration -ConnectionName '${NAME}' -EncryptionMethod AES256 -IntegrityCheckMethod SHA256 -DHGroup Group14 -CipherTransformConstants AES256 -AuthenticationTransformConstants SHA256128 -PfsGroup None -Force -ErrorAction Stop`;
const NO_COMMON_CIPHER = 13868;

/** The error text key (renderer/i18n.js) for a code of rasdial; -1 = no answer within DIAL_MS. */
function dialError(code, protocol) {
  if ([691, 645, 629, 649].includes(code)) return 'VPN_AUTH_FAILED';
  if ([-1, 789, 809, 638, 800, 678, 868, 718].includes(code)) return protocol === 'l2tp' ? 'VPN_NO_ANSWER_KEY' : 'VPN_NO_ANSWER'; // a wrong shared key looks the same
  if ([13801, 13806, 13819, 798].includes(code)) return 'VPN_CERT';
  return `VPN_FAILED:${code}`;
}

const isUp = () => Boolean(os.networkInterfaces()[NAME]);

class WinVpn {
  /** log(text): a line for the log page. */
  constructor(log) {
    this.log = log;
    this.run = null; // { key, protocol, ready, stop, ended, timer, cancelled } of the connection wanted now
    this.closing = Promise.resolve();
  }

  /** Runs a Windows program; resolves with { code, error } (code -1 when it took too long). `gentle`: it is stopped by ending its input. */
  exec(run, file, args, { input = '', timeout, gentle = false }) {
    const ended = new Promise((resolve) => {
      let error = '';
      let late = false;
      let last = null;
      const child = spawn(file, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
      const stop = () => {
        if (!gentle) { child.kill(); return; }
        child.stdin.end();
        last ||= setTimeout(() => child.kill(), 12000);
      };
      if (run) run.stop = stop;
      const timer = setTimeout(() => { late = true; stop(); }, timeout);
      const end = (code) => { clearTimeout(timer); clearTimeout(last); if (run) run.stop = null; resolve({ code: late ? -1 : code, error: error.trim() }); };
      child.stderr.on('data', (b) => { if (error.length < 2000) error += b; });
      child.stdin.on('error', () => {});
      if (gentle) child.stdin.write(input); else child.stdin.end(input);
      child.on('error', (e) => { error = e.message; end(-2); });
      child.on('close', end);
    });
    if (run) run.ended = ended;
    return ended;
  }

  powershell(run, script, { login = '', timeout = 30000, gentle = false } = {}) {
    return this.exec(run, PS, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { input: login && `${Buffer.from(login).toString('base64')}\n`, timeout, gentle });
  }

  dial(run) {
    return run.protocol === 'l2tp' ? this.powershell(run, DIAL_L2TP, { login: run.key, timeout: DIAL_MS, gentle: true }) : this.exec(run, RASDIAL, [NAME], { timeout: DIAL_MS });
  }

  /** Connects to `server`; an unchanged connection that is still up stays as it is. wanted(): false once it is no longer needed. */
  async up(server, wanted = () => true) {
    if (process.platform !== 'win32') throw new Error('VPN_WINDOWS_ONLY');
    const { protocol, address, username, password, psk = '' } = server;
    const login = JSON.stringify({ protocol, address, username, password, psk });
    if (this.run && this.run.key === login && this.run.ready && isUp()) return;
    await this.down();
    const run = { key: login, protocol, ready: false, stop: null, ended: null, timer: null, cancelled: false };
    const check = () => { if (run.cancelled || !wanted()) throw new Error('CANCELLED'); };
    check();
    this.run = run;
    try {
      const made = await this.powershell(run, protocol === 'l2tp' ? CREATE : CREATE + SAVE_LOGIN, { login });
      check();
      if (made.code) throw new Error(`VPN_FAILED:${made.error.split(/\r?\n/)[0].slice(0, 200) || made.code}`);
      let { code } = await this.dial(run);
      check();
      if (code === NO_COMMON_CIPHER) {
        await this.powershell(run, STRONGER);
        check();
        ({ code } = await this.dial(run));
        check();
      }
      if (code) { this.log(`[Warning] the VPN of Windows did not connect (error ${code})`); throw new Error(dialError(code, protocol)); }
    } catch (e) {
      if (this.run === run) await this.down();
      throw e;
    }
    run.ready = true;
    this.watch(run);
  }

  /** A connection that breaks (sleep, another network, the server) is dialled again until it is back. */
  watch(run, tries = 0) {
    run.timer = setTimeout(async () => {
      if (isUp()) { this.watch(run); return; }
      if (!tries) this.log('[Warning] the VPN of Windows was cut; connecting again');
      const { code } = await this.dial(run);
      if (run.cancelled) return;
      if (code) this.log(`[Warning] the VPN of Windows did not connect (error ${code}); trying again`);
      else this.log('the VPN of Windows is connected again');
      this.watch(run, code ? tries + 1 : 0);
    }, tries ? AGAIN_MS[Math.min(tries, AGAIN_MS.length) - 1] : WATCH_MS);
  }

  /** Ends the connection, also one that is still being made, and takes it out of Windows' list. */
  down() {
    const { run } = this;
    if (run) {
      this.run = null;
      run.cancelled = true;
      clearTimeout(run.timer);
      if (run.stop) run.stop();
      this.closing = Promise.resolve(run.ended).then(() => this.remove());
    }
    return this.closing;
  }

  async remove() {
    const { code, error } = await this.powershell(null, `${REMOVE}\nif ($entry) { throw "still there ($code)" }\nexit 0`);
    if (code) this.log(`[Warning] the VPN of Windows could not be ended: ${error.split(/\r?\n/)[0] || code}`);
  }

  /** What a crash of Best left behind. */
  clean() {
    if (process.platform !== 'win32') return;
    let left = isUp();
    try { left ||= fs.readFileSync(PHONE_BOOK, 'latin1').includes(`[${NAME}]`); } catch { /* no VPN on this computer */ }
    if (left) this.closing = this.remove(); // the next connection waits for it
  }
}

module.exports = { WinVpn, NAME, dialError };
