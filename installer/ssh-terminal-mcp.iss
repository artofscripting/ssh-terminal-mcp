; ============================================================================
;  SSH Terminal MCP - Windows installer (Inno Setup)
;
;  Produces a single, self-contained setup.exe that:
;    * installs a self-contained server executable (Node runtime embedded via
;      a Single Executable Application - no Node.js needed on the target)
;    * registers it as an auto-start Windows service via WinSW
;    * lets the server auto-generate its API key on first start
;    * surfaces the API key + client config to the user
;    * upgrades cleanly (stops a prior service, including old install.ps1 ones)
;    * uninstalls the service and (optionally) the saved data
;
;  Build:  "%LOCALAPPDATA%\Programs\Inno Setup 6\ISCC.exe" installer\ssh-terminal-mcp.iss
; ============================================================================

#define MyAppName "SSH Terminal MCP"
#define MyAppVersion "1.5.0"
#define MyAppPublisher "SSH Terminal MCP"
#define MyAppExeName "ssh-terminal-mcp.exe"
#define MyServiceId "ssh-terminal"

[Setup]
AppId={{B7F3A2C1-5E4D-4A9B-8C2E-1F6D3A9B4C77}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
VersionInfoVersion={#MyAppVersion}
VersionInfoDescription={#MyAppName} Setup
DefaultDirName={autopf}\ssh-terminal
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
UninstallDisplayName={#MyAppName}
UninstallDisplayIcon={app}\{#MyAppExeName}
OutputDir=..\dist-installer
OutputBaseFilename=SSH-Terminal-MCP-Setup-{#MyAppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupMutex=SSHTerminalMcpSetupMutex

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Dirs]
Name: "{app}\logs"
Name: "{commonappdata}\ssh-terminal"

[Files]
Source: "..\build\payload\{#MyAppExeName}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\build\payload\winsw.exe"; DestDir: "{app}"; Flags: ignoreversion

; Remove payloads from a previous install.ps1 / older installer so nothing lingers.
[InstallDelete]
Type: filesandordirs; Name: "{app}\dist"
Type: filesandordirs; Name: "{app}\node_modules"
Type: files; Name: "{app}\mcp-server.exe"
Type: files; Name: "{app}\mcp-server.xml"
Type: files; Name: "{app}\node.exe"
Type: files; Name: "{app}\package.json"
Type: files; Name: "{app}\package-lock.json"

[Icons]
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"

[Run]
Filename: "{app}\connect-info.txt"; Description: "View connection info (endpoints + API key + client config)"; Flags: postinstall shellexec skipifsilent
Filename: "{group}\{#MyAppName} Docs.url"; Description: "Open the documentation page in a browser"; Flags: postinstall shellexec skipifsilent unchecked

[UninstallDelete]
Type: files; Name: "{app}\winsw.xml"
Type: files; Name: "{app}\connect-info.txt"
Type: filesandordirs; Name: "{app}\logs"
Type: files; Name: "{group}\{#MyAppName} Docs.url"
Type: files; Name: "{group}\{#MyAppName} Terminal.url"

[Code]
var
  ParamsPage: TInputQueryWizardPage;
  TlsPage: TInputOptionWizardPage;

const
  SERVICE_ID = '{#MyServiceId}';

function XmlEscape(const S: string): string;
begin
  Result := S;
  StringChangeEx(Result, '&', '&amp;', True);
  StringChangeEx(Result, '<', '&lt;', True);
  StringChangeEx(Result, '>', '&gt;', True);
  StringChangeEx(Result, '"', '&quot;', True);
end;

procedure InitializeWizard;
begin
  ParamsPage := CreateInputQueryPage(wpSelectDir,
    'Server Configuration',
    'Configure the SSH Terminal MCP HTTP service.',
    'These values are written into the Windows service. Re-run Setup to change them later.' + #13#10 +
    'The API key is generated automatically on first start; Setup will show it when finished.');
  ParamsPage.Add('Bind address (use 127.0.0.1 for localhost only):', False);
  ParamsPage.Add('Port:', False);
  ParamsPage.Add('Allowed browser origins for CORS (comma-separated; origin only, no path):', False);
  ParamsPage.Add('Syslog server for audit logs (host or host:port; blank = disabled):', False);
  ParamsPage.Add('Syslog transport (udp or tcp):', False);
  ParamsPage.Add('TLS certificate PEM path (optional; blank = self-signed):', False);
  ParamsPage.Add('TLS private key PEM path (optional; required if cert set):', False);
  ParamsPage.Values[0] := '127.0.0.1';
  ParamsPage.Values[1] := '5500';
  { CORS matches the request Origin exactly (scheme+host+port), so one origin
    entry covers every page/path on that host, e.g. the AI-Cyber-Operator pages. }
  ParamsPage.Values[2] := 'https://artofscripting.github.io';
  { Audit logging: every tool call / connection event is sent to this syslog
    collector with secrets stripped (passwords, keys, tokens replaced by an MD5). }
  ParamsPage.Values[3] := '';
  ParamsPage.Values[4] := 'udp';
  ParamsPage.Values[5] := '';
  ParamsPage.Values[6] := '';

  { HTTPS on/off checkbox. A self-signed cert is generated on first start and
    reused, unless a certificate + key path are given above. }
  TlsPage := CreateInputOptionPage(ParamsPage.ID,
    'Transport Security (HTTPS)',
    'Encrypt the MCP endpoint with TLS.',
    'Enable this so a browser app served over HTTPS can reach the server without' + #13#10 +
    'mixed-content errors. A self-signed certificate is generated automatically on' + #13#10 +
    'first start (reused afterwards), unless you supplied your own cert + key above.' + #13#10 +
    'With a self-signed cert, trust it once in the browser (open the /health URL).',
    False, False);
  TlsPage.Add('Serve the MCP server over HTTPS (TLS)');
  TlsPage.Values[0] := False;
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  p: Integer;
begin
  Result := True;
  if (ParamsPage <> nil) and (CurPageID = ParamsPage.ID) then
  begin
    if Trim(ParamsPage.Values[0]) = '' then
    begin
      MsgBox('Please enter a bind address (for example 127.0.0.1).', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    p := StrToIntDef(Trim(ParamsPage.Values[1]), -1);
    if (p < 1) or (p > 65535) then
    begin
      MsgBox('Port must be a number between 1 and 65535.', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    if (Trim(ParamsPage.Values[4]) <> '') and
       (LowerCase(Trim(ParamsPage.Values[4])) <> 'udp') and
       (LowerCase(Trim(ParamsPage.Values[4])) <> 'tcp') then
    begin
      MsgBox('Syslog transport must be "udp" or "tcp" (or blank).', mbError, MB_OK);
      Result := False;
      Exit;
    end;
    { TLS cert and key must be supplied together, and must exist. }
    if (Trim(ParamsPage.Values[5]) <> '') or (Trim(ParamsPage.Values[6]) <> '') then
    begin
      if (Trim(ParamsPage.Values[5]) = '') or (Trim(ParamsPage.Values[6]) = '') then
      begin
        MsgBox('Provide BOTH a TLS certificate and a private key path, or leave both blank for a self-signed certificate.', mbError, MB_OK);
        Result := False;
        Exit;
      end;
      if not FileExists(Trim(ParamsPage.Values[5])) then
      begin
        MsgBox('TLS certificate file not found:' + #13#10 + Trim(ParamsPage.Values[5]), mbError, MB_OK);
        Result := False;
        Exit;
      end;
      if not FileExists(Trim(ParamsPage.Values[6])) then
      begin
        MsgBox('TLS private key file not found:' + #13#10 + Trim(ParamsPage.Values[6]), mbError, MB_OK);
        Result := False;
        Exit;
      end;
    end;
  end;
end;

{ Stop + remove any already-installed service before files are replaced,
  so the running executable is not locked. Covers this installer's WinSW,
  the older install.ps1 wrapper (mcp-server.exe), and a raw SCM entry. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  rc: Integer;
  winsw, oldWrap: string;
begin
  Result := '';
  winsw := ExpandConstant('{app}\winsw.exe');
  oldWrap := ExpandConstant('{app}\mcp-server.exe');
  if FileExists(winsw) then
  begin
    Exec(winsw, 'stop', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, rc);
    Exec(winsw, 'uninstall', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, rc);
  end;
  if FileExists(oldWrap) then
  begin
    Exec(oldWrap, 'stop', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, rc);
    Exec(oldWrap, 'uninstall', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, rc);
  end;
  Exec(ExpandConstant('{sys}\sc.exe'), 'stop ' + SERVICE_ID, '', SW_HIDE, ewWaitUntilTerminated, rc);
  Exec(ExpandConstant('{sys}\sc.exe'), 'stop ssh-teminal', '', SW_HIDE, ewWaitUntilTerminated, rc);
  Sleep(2500);
end;

procedure WriteServiceXml(const HostAddr, Port, Cors, DataDir, VaultUser, UserProfile, SyslogServer, SyslogProto, Scheme, TlsCert, TlsKey: string);
var
  xml, envs, sHost, sPort, sProto: string;
  colon: Integer;
begin
  envs :=
    '  <env name="TRANSPORT" value="http" />' + #13#10 +
    '  <env name="HOST" value="' + XmlEscape(HostAddr) + '" />' + #13#10 +
    '  <env name="PORT" value="' + XmlEscape(Port) + '" />' + #13#10 +
    '  <env name="SSH_TERMINAL_MCP_HOME" value="' + XmlEscape(DataDir) + '" />' + #13#10 +
    '  <env name="SSH_TERMINAL_MCP_VAULT_USER" value="' + XmlEscape(VaultUser) + '" />' + #13#10 +
    '  <env name="USERNAME" value="' + XmlEscape(VaultUser) + '" />' + #13#10 +
    '  <env name="USERPROFILE" value="' + XmlEscape(UserProfile) + '" />' + #13#10 +
    '  <env name="HOME" value="' + XmlEscape(UserProfile) + '" />' + #13#10;
  if Trim(Cors) <> '' then
    envs := envs + '  <env name="SSH_TERMINAL_CORS_ORIGINS" value="' + XmlEscape(Cors) + '" />' + #13#10;

  { Audit logging over syslog. Split an optional host:port; default port 514. }
  if Trim(SyslogServer) <> '' then
  begin
    sHost := Trim(SyslogServer);
    sPort := '514';
    colon := Pos(':', sHost);
    if colon > 0 then
    begin
      sPort := Copy(sHost, colon + 1, Length(sHost) - colon);
      sHost := Copy(sHost, 1, colon - 1);
    end;
    sProto := LowerCase(Trim(SyslogProto));
    if sProto = '' then sProto := 'udp';
    envs := envs +
      '  <env name="SSH_TERMINAL_MCP_SYSLOG_HOST" value="' + XmlEscape(sHost) + '" />' + #13#10 +
      '  <env name="SSH_TERMINAL_MCP_SYSLOG_PORT" value="' + XmlEscape(sPort) + '" />' + #13#10 +
      '  <env name="SSH_TERMINAL_MCP_SYSLOG_PROTOCOL" value="' + XmlEscape(sProto) + '" />' + #13#10;
  end;

  { HTTPS / TLS. Checkbox turns it on; a self-signed cert is generated on first
    start unless an explicit cert + key path are supplied. }
  if Scheme = 'https' then
  begin
    envs := envs + '  <env name="SSH_TERMINAL_MCP_TLS" value="true" />' + #13#10;
    if (Trim(TlsCert) <> '') and (Trim(TlsKey) <> '') then
      envs := envs +
        '  <env name="SSH_TERMINAL_MCP_TLS_CERT" value="' + XmlEscape(Trim(TlsCert)) + '" />' + #13#10 +
        '  <env name="SSH_TERMINAL_MCP_TLS_KEY" value="' + XmlEscape(Trim(TlsKey)) + '" />' + #13#10;
  end;

  xml :=
    '<service>' + #13#10 +
    '  <id>' + SERVICE_ID + '</id>' + #13#10 +
    '  <name>{#MyAppName}</name>' + #13#10 +
    '  <description>SSH Terminal MCP Streamable HTTP server (API key required). Endpoint ' + Scheme + '://' +
        XmlEscape(HostAddr) + ':' + XmlEscape(Port) + '/mcp</description>' + #13#10 +
    '  <executable>' + XmlEscape(ExpandConstant('{app}\{#MyAppExeName}')) + '</executable>' + #13#10 +
    '  <workingdirectory>' + XmlEscape(ExpandConstant('{app}')) + '</workingdirectory>' + #13#10 +
    '  <logpath>' + XmlEscape(ExpandConstant('{app}\logs')) + '</logpath>' + #13#10 +
    '  <log mode="roll-by-size"><sizeThreshold>10240</sizeThreshold><keepFiles>8</keepFiles></log>' + #13#10 +
    '  <onfailure action="restart" delay="5 sec"/>' + #13#10 +
    '  <onfailure action="restart" delay="10 sec"/>' + #13#10 +
    '  <onfailure action="none"/>' + #13#10 +
    '  <resetfailure>1 hour</resetfailure>' + #13#10 +
    '  <startmode>Automatic</startmode>' + #13#10 +
    '  <delayedAutoStart>true</delayedAutoStart>' + #13#10 +
    envs +
    '</service>' + #13#10;

  SaveStringToFile(ExpandConstant('{app}\winsw.xml'), xml, False);
end;

procedure WriteConnectInfo(const HostAddr, Port, ApiKey, DataDir, SyslogServer, SyslogProto, Scheme, TlsCert: string);
var
  info, keyShown, base, auditLine, tlsLine: string;
begin
  base := Scheme + '://' + HostAddr + ':' + Port;
  if ApiKey <> '' then
    keyShown := ApiKey
  else
    keyShown := '(not captured yet - see ' + DataDir + '\api-key, or the service log)';
  if Trim(SyslogServer) <> '' then
    auditLine := 'Audit logs:        syslog ' + LowerCase(SyslogProto) + '://' + SyslogServer +
      ' (secrets stripped, MD5 left in place)' + #13#10
  else
    auditLine := 'Audit logs:        disabled (re-run Setup to add a syslog server)' + #13#10;
  if Scheme = 'https' then
  begin
    if Trim(TlsCert) <> '' then
      tlsLine := 'TLS:               on (your certificate: ' + Trim(TlsCert) + ')' + #13#10
    else
      tlsLine := 'TLS:               on (self-signed; cert at ' + DataDir + '\tls-cert.pem).' + #13#10 +
                 '                   Browsers warn once - open ' + base + '/health and trust it.' + #13#10;
  end
  else
    tlsLine := 'TLS:               off (re-run Setup and tick HTTPS to enable)' + #13#10;

  info :=
    '{#MyAppName} - Connection Info' + #13#10 +
    '====================================' + #13#10 + #13#10 +
    'The server runs as the auto-start Windows service "' + SERVICE_ID + '".' + #13#10 + #13#10 +
    'Endpoints:' + #13#10 +
    '  MCP:      ' + base + '/mcp        (API key required)' + #13#10 +
    '  Docs:     ' + base + '/docs       (public)' + #13#10 +
    '  Terminal: ' + base + '/terminal   (enter API key in page)' + #13#10 +
    '  Health:   ' + base + '/health     (public)' + #13#10 + #13#10 +
    'API key:' + #13#10 +
    '  ' + keyShown + #13#10 + #13#10 +
    'Config / data dir: ' + DataDir + #13#10 +
    '  (hosts.json, api-key, encrypted secrets)' + #13#10 +
    'Service logs:      ' + ExpandConstant('{app}\logs') + #13#10 +
    auditLine +
    tlsLine + #13#10 +
    '--------------------------------------------------------------------' + #13#10 +
    'Add to Claude Code (CLI):' + #13#10 + #13#10 +
    '  claude mcp add --transport http ssh-terminal ' + base + '/mcp --header "Authorization: Bearer ' + keyShown + '"' + #13#10 + #13#10 +
    'Add to Cursor / Claude Desktop (mcp.json):' + #13#10 + #13#10 +
    '  {' + #13#10 +
    '    "mcpServers": {' + #13#10 +
    '      "ssh-terminal": {' + #13#10 +
    '        "type": "http",' + #13#10 +
    '        "url": "' + base + '/mcp",' + #13#10 +
    '        "headers": { "Authorization": "Bearer ' + keyShown + '" }' + #13#10 +
    '      }' + #13#10 +
    '    }' + #13#10 +
    '  }' + #13#10 + #13#10 +
    '--------------------------------------------------------------------' + #13#10 +
    'Manage the service:' + #13#10 +
    '  net stop ' + SERVICE_ID + '   /   net start ' + SERVICE_ID + #13#10 +
    '  "' + ExpandConstant('{app}\winsw.exe') + '" status' + #13#10 + #13#10 +
    'To uninstall: Settings > Apps, or the Start Menu uninstall shortcut.' + #13#10;

  SaveStringToFile(ExpandConstant('{app}\connect-info.txt'), info, False);
end;

procedure WriteStartMenuShortcuts(const HostAddr, Port, Scheme: string);
var
  base: string;
begin
  base := Scheme + '://' + HostAddr + ':' + Port;
  ForceDirectories(ExpandConstant('{group}'));
  SaveStringToFile(ExpandConstant('{group}\{#MyAppName} Docs.url'),
    '[InternetShortcut]' + #13#10 + 'URL=' + base + '/docs' + #13#10, False);
  SaveStringToFile(ExpandConstant('{group}\{#MyAppName} Terminal.url'),
    '[InternetShortcut]' + #13#10 + 'URL=' + base + '/terminal' + #13#10, False);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  rc, i: Integer;
  dataDir, apiKey, hostAddr, port, cors, vaultUser, userProfile, keyFile: string;
  syslogServer, syslogProto, scheme, tlsCert, tlsKey: string;
  raw: AnsiString;
begin
  if CurStep = ssPostInstall then
  begin
    hostAddr := Trim(ParamsPage.Values[0]);
    port := Trim(ParamsPage.Values[1]);
    cors := Trim(ParamsPage.Values[2]);
    syslogServer := Trim(ParamsPage.Values[3]);
    syslogProto := Trim(ParamsPage.Values[4]);
    tlsCert := Trim(ParamsPage.Values[5]);
    tlsKey := Trim(ParamsPage.Values[6]);
    if TlsPage.Values[0] then scheme := 'https' else scheme := 'http';
    dataDir := ExpandConstant('{commonappdata}\ssh-terminal');
    vaultUser := GetEnv('USERNAME');
    userProfile := GetEnv('USERPROFILE');
    if vaultUser = '' then vaultUser := 'ssh-terminal-mcp';
    if userProfile = '' then userProfile := ExpandConstant('{commonappdata}\ssh-terminal');

    ForceDirectories(dataDir);
    ForceDirectories(ExpandConstant('{app}\logs'));

    WriteServiceXml(hostAddr, port, cors, dataDir, vaultUser, userProfile, syslogServer, syslogProto, scheme, tlsCert, tlsKey);

    Exec(ExpandConstant('{app}\winsw.exe'), 'install', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, rc);
    Exec(ExpandConstant('{app}\winsw.exe'), 'start', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, rc);

    { The service generates the API key into DataDir\api-key on first start. }
    keyFile := dataDir + '\api-key';
    apiKey := '';
    for i := 1 to 12 do
    begin
      Sleep(1000);
      if FileExists(keyFile) then
      begin
        if LoadStringFromFile(keyFile, raw) then
        begin
          apiKey := Trim(String(raw));
          if apiKey <> '' then Break;
        end;
      end;
    end;

    WriteConnectInfo(hostAddr, port, apiKey, dataDir, syslogServer, syslogProto, scheme, tlsCert);
    WriteStartMenuShortcuts(hostAddr, port, scheme);

    if apiKey <> '' then
      MsgBox('{#MyAppName} is installed and running.' + #13#10 + #13#10 +
             'Endpoint: ' + scheme + '://' + hostAddr + ':' + port + '/mcp' + #13#10 +
             'API key:  ' + apiKey + #13#10 + #13#10 +
             'Full connection info and client config were saved to:' + #13#10 +
             ExpandConstant('{app}\connect-info.txt'), mbInformation, MB_OK)
    else
      MsgBox('{#MyAppName} is installed, but the API key was not captured yet.' + #13#10 +
             'The service may still be starting. Check:' + #13#10 +
             dataDir + '\api-key' + #13#10 + 'and the logs in ' + ExpandConstant('{app}\logs'),
             mbInformation, MB_OK);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  rc: Integer;
  exe, dataDir: string;
begin
  if CurUninstallStep = usUninstall then
  begin
    exe := ExpandConstant('{app}\winsw.exe');
    if FileExists(exe) then
    begin
      Exec(exe, 'stop', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, rc);
      Exec(exe, 'uninstall', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, rc);
      Sleep(1500);
    end;
    Exec(ExpandConstant('{sys}\sc.exe'), 'stop ' + SERVICE_ID, '', SW_HIDE, ewWaitUntilTerminated, rc);
    Exec(ExpandConstant('{sys}\sc.exe'), 'delete ' + SERVICE_ID, '', SW_HIDE, ewWaitUntilTerminated, rc);

    dataDir := ExpandConstant('{commonappdata}\ssh-terminal');
    if DirExists(dataDir) then
    begin
      if MsgBox('Remove configuration and saved data (hosts, API key, encrypted secrets) in:' + #13#10 +
                dataDir + '?' + #13#10 + #13#10 +
                'Choose No to keep them for a future reinstall.', mbConfirmation, MB_YESNO) = IDYES then
        DelTree(dataDir, True, True, True);
    end;
  end;
end;
