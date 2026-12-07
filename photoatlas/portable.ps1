# Photo Atlas helper: reads a phone or camera that Windows shows under "This PC" as a portable device
# (an Android phone in "File transfer" mode, a camera on its cable). Windows has no drive letter for
# those, so they are read through Windows' own shell, the same way File Explorer does.
#
# Started by photoatlas/portable.py, which sends one JSON command per line and reads JSON lines back:
#   {"do":"devices"}                          -> {"ok":true,"devices":[{"n":0,"name":"...","storages":1,"photos":true}]}
#   {"do":"list","d":0}                       -> {"f":[n, "path", "name", size, "modified"]} per file, then {"ok":true,"count":N}
#   {"do":"fetch","n":5,"to":"C:\\...","size":123,"wait":60} -> {"ok":true,"file":"IMG.jpg","size":123}
#   {"do":"quit"}
# Anything that goes wrong is answered with {"ok":false,"error":"..."}.
#
# It only READS the device: nothing on it is changed, renamed or deleted. The one thing this script
# writes is the copy of one file into the empty folder it is given by "fetch".
# Keep this file plain ASCII.

$ErrorActionPreference = 'Stop'
$shell = New-Object -ComObject Shell.Application
$script:devices = @()                                   # the shell items of the last "devices"
$script:files = New-Object System.Collections.ArrayList # the shell items of the last "list", by number

function Reply($obj) {
    $json = ConvertTo-Json $obj -Compress -Depth 6
    # plain ASCII on the wire, so no code page can spoil a file name
    $json = [regex]::Replace($json, '[^\x20-\x7E]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
}

function Get-FileName($item) {
    # .Name can come without the extension (Windows' "hide extensions"); the file name property has it
    $name = ''
    try { $name = [string]$item.ExtendedProperty('System.FileName') } catch { }
    if (-not $name) { $name = [string]$item.Name }
    if ($name -notmatch '\.[A-Za-z0-9]{1,5}$') {
        $ext = ''
        try { $ext = [string]$item.ExtendedProperty('System.FileExtension') } catch { }
        if ($ext) { $name = $name + $ext }
    }
    return $name
}

function Get-FileSize($item) {
    $size = $null
    try { $size = $item.ExtendedProperty('System.Size') } catch { }
    if ($size -eq $null) { try { $size = $item.Size } catch { } }
    try { $size = [int64]$size } catch { $size = -1 }
    if ($size -le 0) { return [int64]-1 }                # not known
    return $size
}

function Get-FileDate($item) {
    $date = $null
    try { $date = [datetime]$item.ModifyDate } catch { }
    if ($date -eq $null -or $date.Year -lt 1980) {
        try { $date = ([datetime]$item.ExtendedProperty('System.DateModified')).ToLocalTime() } catch { $date = $null }
    }
    if ($date -eq $null -or $date.Year -lt 1980) { return '' }
    return $date.ToString('yyyy-MM-ddTHH:mm:ss')
}

function Find-Devices {
    # PA_PORTABLE_ROOT: a folder that stands in for "This PC" (the tests; never set by the app itself)
    $root = $env:PA_PORTABLE_ROOT
    if ($root) { $pc = $shell.Namespace($root) } else { $pc = $shell.Namespace(17) }
    $found = @()
    if ($pc -eq $null) { return ,$found }
    foreach ($item in @($pc.Items())) {
        if (-not $item.IsFolder) { continue }
        if (-not $root) {
            if ($item.IsFileSystem) { continue }                     # a drive or a folder: not a device
            $path = [string]$item.Path
            if ($path -notmatch '\\\\\?\\') { continue }             # not a device on a cable
            # Apple devices are read by the app's own iPhone reader, which gets the original files
            if ($path -match 'vid_05ac' -or ([string]$item.Name) -match 'iPhone|iPad') { continue }
        }
        $found += $item
    }
    return ,$found
}

function Get-PhotoRoots($device) {
    # every storage of the device (its memory, a memory card) that has a DCIM folder, the camera's place
    $roots = @()
    $storages = 0
    foreach ($storage in @($device.GetFolder.Items())) {
        if (-not $storage.IsFolder) { continue }
        $storages++
        foreach ($child in @($storage.GetFolder.Items())) {
            if ($child.IsFolder -and ([string]$child.Name) -ieq 'DCIM') {
                $roots += ,@([string]$storage.Name, $child)
            }
        }
    }
    return @{ storages = $storages; roots = $roots }
}

function Send-Files($folderItem, $prefix) {
    foreach ($child in @($folderItem.GetFolder.Items())) {
        if ($child.IsFolder) {
            $name = [string]$child.Name
            if ($name.StartsWith('.')) { continue }                  # .thumbnails and other hidden folders
            Send-Files $child ($prefix + '/' + $name)
        } else {
            $name = Get-FileName $child
            if (-not $name -or $name.StartsWith('.')) { continue }   # .trashed-... : photos in the phone's bin
            $n = $script:files.Add($child)
            Reply @{ f = @($n, ($prefix + '/' + $name), $name, (Get-FileSize $child), (Get-FileDate $child)) }
        }
    }
}

function Copy-OneFile($cmd) {
    $item = $script:files[[int]$cmd.n]
    $to = [string]$cmd.to
    if (-not (Test-Path -LiteralPath $to -PathType Container)) { throw 'the folder for the copy does not exist' }
    if (@(Get-ChildItem -LiteralPath $to -Force).Count) { throw 'the folder for the copy is not empty' }
    $dest = $shell.Namespace($to)
    if ($dest -eq $null) { throw 'the folder for the copy could not be opened' }
    # 4 no progress window, 16 yes to all, 512 no "make a folder?" question, 1024 no error window
    [void]$dest.CopyHere($item, 4 + 16 + 512 + 1024)
    $size = [int64]$cmd.size
    $deadline = (Get-Date).AddSeconds([int]$cmd.wait)
    $last = [int64]-1
    $still = 0
    while ((Get-Date) -lt $deadline) {
        $got = @(Get-ChildItem -LiteralPath $to -File -Force)
        if ($got.Count -ge 1) {
            $file = $got[0]
            $len = [int64]$file.Length
            if ($len -eq $last) { $still++ } else { $still = 0; $last = $len }
            # complete: the size the device named; or, when it named none or another, a size that stopped growing
            $ready = ($size -gt 0 -and $len -eq $size) -or ($size -le 0 -and $len -gt 0 -and $still -ge 4) -or ($len -gt 0 -and $still -ge 25)
            if ($ready) {
                try {
                    $stream = [IO.File]::Open($file.FullName, 'Open', 'Read', 'None')   # fails while Windows still writes it
                    $stream.Close()
                    Reply @{ ok = $true; file = [string]$file.Name; size = $len }
                    return
                } catch { }
            }
        }
        Start-Sleep -Milliseconds 120
    }
    throw 'the device did not hand over the file in time'
}

$go = $true
while ($go) {
    $line = [Console]::In.ReadLine()
    if ($line -eq $null) { break }                                   # the app has gone
    if (-not $line.Trim()) { continue }
    try {
        $cmd = ConvertFrom-Json $line
        if ($cmd.do -eq 'devices') {
            $script:devices = Find-Devices
            $out = @()
            for ($i = 0; $i -lt $script:devices.Count; $i++) {
                $info = Get-PhotoRoots $script:devices[$i]
                $out += @{ n = $i; name = [string]$script:devices[$i].Name; storages = $info.storages; photos = ($info.roots.Count -gt 0) }
            }
            Reply @{ ok = $true; devices = @($out) }
        } elseif ($cmd.do -eq 'list') {
            $script:files.Clear()
            $info = Get-PhotoRoots $script:devices[[int]$cmd.d]
            foreach ($root in $info.roots) { Send-Files $root[1] ($root[0] + '/DCIM') }
            Reply @{ ok = $true; count = $script:files.Count }
        } elseif ($cmd.do -eq 'fetch') {
            Copy-OneFile $cmd
        } elseif ($cmd.do -eq 'quit') {
            $go = $false
        } else {
            throw 'unknown command'
        }
    } catch {
        Reply @{ ok = $false; error = [string]$_.Exception.Message }
    }
}
