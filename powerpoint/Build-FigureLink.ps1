#requires -Version 5.1
<#
.SYNOPSIS
Add FigureLink's Ribbon to a new copy of an unsigned PowerPoint add-in.
.EXAMPLE
.\Build-FigureLink.ps1 -Source .\Base.ppam -Output .\FigureLink.ppam
.NOTES
First import FigureLink.bas manually in PowerPoint and save as a PowerPoint
Add-in (*.ppam). Close the file. This script does not import or verify VBA
source code, change security settings, sign files or install the add-in.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$Source,
    [Parameter(Mandatory=$true)][string]$Output
)
Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression

$relNS = 'http://schemas.openxmlformats.org/package/2006/relationships'
$typeNS = 'http://schemas.openxmlformats.org/package/2006/content-types'
$ribbonNS = 'http://schemas.microsoft.com/office/2006/01/customui'
$ribbonRel = 'http://schemas.microsoft.com/office/2006/relationships/ui/extensibility'
$ribbonPart = 'customUI/customUI.xml'
$mainType = 'application/vnd.ms-powerpoint.addin.macroEnabled.main+xml'
$macroPart = 'ppt/vbaProject.bin'
$relPart = '_rels/.rels'
$typePart = '[Content_Types].xml'

function Resolve-FigureLinkPath([string]$Name) {
    if ($Name -match '^(\\\\|//)' -or [IO.Path]::GetExtension($Name) -ine '.ppam') {
        throw 'Use local .ppam paths for both -Source and -Output.'
    }
    $path = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Name)
    if ($path -match '^(\\\\|//)' -or ($path -replace '^[A-Za-z]:','') -match ':') {
        throw 'Remote paths and alternate data streams are unsupported.'
    }
    return $path
}

function Read-FigureLinkXml([IO.Stream]$Stream) {
    try {
        $settings = [Xml.XmlReaderSettings]::new()
        $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
        $settings.XmlResolver = $null
        $settings.MaxCharactersInDocument = 2MB
        $reader = [Xml.XmlReader]::Create($Stream, $settings)
        try {
            $doc = [Xml.XmlDocument]::new()
            $doc.XmlResolver = $null
            $doc.PreserveWhitespace = $true
            $doc.Load($reader)
            return ,$doc
        } finally { $reader.Dispose() }
    } finally { $Stream.Dispose() }
}

function Write-FigureLinkXml($Archive, [string]$Name, [Xml.XmlDocument]$Document) {
    $existing = $Archive.GetEntry($Name)
    if ($null -ne $existing) { $existing.Delete() }
    $stream = $Archive.CreateEntry($Name).Open()
    try { $Document.Save($stream) } finally { $stream.Dispose() }
}

function Get-FigureLinkMacroHash($Archive) {
    $stream = $Archive.GetEntry($macroPart).Open()
    try {
        $hash = [Security.Cryptography.SHA256]::Create()
        try { return [BitConverter]::ToString($hash.ComputeHash($stream)) }
        finally { $hash.Dispose() }
    } finally { $stream.Dispose() }
}

$from = Resolve-FigureLinkPath $Source
$to = Resolve-FigureLinkPath $Output
if (-not [IO.File]::Exists($from)) { throw 'Source add-in not found.' }
if (-not [IO.Directory]::Exists([IO.Path]::GetDirectoryName($to))) { throw 'Output directory not found.' }
if ([IO.File]::Exists($to) -or [IO.Directory]::Exists($to)) { throw 'Output exists. Choose a new name.' }

# Validate the local Ribbon definition before opening the base package.
$uiPath = [IO.Path]::Combine($PSScriptRoot, 'customUI.xml')
$ribbon = Read-FigureLinkXml ([IO.File]::OpenRead($uiPath))
if ($ribbon.DocumentElement.LocalName -cne 'customUI' -or $ribbon.DocumentElement.NamespaceURI -cne $ribbonNS) {
    throw 'Unexpected customUI.xml root or namespace.'
}
foreach ($node in $ribbon.SelectNodes('//*')) {
    if ($node.NamespaceURI -cne $ribbonNS -or $node.LocalName -cnotin @('customUI','ribbon','tabs','tab','group','button')) {
        throw 'Unexpected Ribbon element. Restore the supplied customUI.xml.'
    }
    foreach ($attr in $node.Attributes) {
        if ($attr.Name -cnotin @('xmlns','id','label','showImage','screentip','supertip','onAction') -or
            ($attr.Name -ceq 'onAction' -and $node.LocalName -cne 'button')) {
            throw 'Unexpected Ribbon attribute. Restore the supplied customUI.xml.'
        }
    }
}
$buttons = $ribbon.GetElementsByTagName('button', $ribbonNS)
$callbacks = @('FLWorkbenchRibbon', 'FLImportRibbon', 'FLExportRibbon')
if ($buttons.Count -ne 3) { throw 'Expected three FigureLink Ribbon buttons.' }
for ($i = 0; $i -lt 3; $i++) {
    if ($buttons.Item($i).GetAttribute('onAction') -cne $callbacks[$i]) {
        throw 'Unexpected Ribbon callback. Restore the supplied customUI.xml.'
    }
}

# Work only on an in-memory copy. Never open the source for writing.
$buffer = [IO.MemoryStream]::new()
try {
    $srcStream = [IO.File]::OpenRead($from)
    try {
        if ($srcStream.Length -gt 64MB) { throw 'Use a clean base add-in of at most 64 MiB.' }
        $srcStream.CopyTo($buffer)
    } finally { $srcStream.Dispose() }
    $buffer.Position = 0
    try {
        $zip = [IO.Compression.ZipArchive]::new($buffer, [IO.Compression.ZipArchiveMode]::Update, $true)
    } catch { throw 'Cannot open this add-in. Use an unencrypted PowerPoint-generated PPAM.' }
    try {
        $seen = @{}
        $total = 0L
        foreach ($entry in $zip.Entries) {
            $name = $entry.FullName
            if ($seen.ContainsKey($name) -or $name -match '(^/|//|\\|%|:|(^|/)\.{1,2}(/|$))') {
                throw 'Duplicate or unsupported package part. Use a fresh base add-in.'
            }
            $seen[$name] = $true
            if ($name -match 'signature|customUI') { throw 'Existing signature or Ribbon detected. Build from an unsigned base without a Ribbon.' }
            $total += $entry.Length
            if ($total -gt 128MB -or $seen.Count -gt 4096) { throw 'Base add-in exceeds safe build limits.' }
        }
        foreach ($name in @($relPart, $typePart, 'ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', $macroPart)) {
            if ($null -eq $zip.GetEntry($name)) { throw "Missing required PPAM part: $name" }
        }

        $types = Read-FigureLinkXml ($zip.GetEntry($typePart).Open())
        if ($types.DocumentElement.LocalName -cne 'Types' -or $types.DocumentElement.NamespaceURI -cne $typeNS) {
            throw 'Invalid package content types.'
        }
        $overrides = @{}
        $defaults = @{}
        foreach ($node in $types.DocumentElement.ChildNodes) {
            if ($node.NodeType -ne [Xml.XmlNodeType]::Element) { continue }
            $content = $node.GetAttribute('ContentType')
            $part = $node.GetAttribute('PartName')
            if (("$part $content") -match 'signature|customUI') { throw 'Existing signature or Ribbon content type detected.' }
            if ($node.LocalName -ceq 'Override') {
                if ($overrides.ContainsKey($part)) { throw 'Duplicate content type override.' }
                $overrides[$part] = $content
            } elseif ($node.LocalName -ceq 'Default') {
                $ext = $node.GetAttribute('Extension')
                if ($defaults.ContainsKey($ext)) { throw 'Duplicate default content type.' }
                $defaults[$ext] = $content
            }
        }
        if ($overrides['/ppt/presentation.xml'] -ine $mainType) {
            throw 'This is not a PowerPoint add-in. Save as PowerPoint Add-in (*.ppam) in PowerPoint. Do not rename a PPTM.'
        }
        $vbaType = $defaults['bin']
        if ($overrides.ContainsKey("/$macroPart")) { $vbaType = $overrides["/$macroPart"] }
        if ($vbaType -ine 'application/vnd.ms-office.vbaProject') { throw 'Missing VBA project content type.' }

        $mainCount = 0
        $vbaCount = 0
        foreach ($entry in $zip.Entries) {
            if ($entry.FullName -notmatch '\.rels$') { continue }
            $rels = Read-FigureLinkXml ($entry.Open())
            if ($rels.DocumentElement.LocalName -cne 'Relationships' -or $rels.DocumentElement.NamespaceURI -cne $relNS) {
                throw 'Invalid package relationships.'
            }
            if ($entry.FullName -ceq $relPart) { $rootRels = $rels }
            foreach ($link in $rels.GetElementsByTagName('Relationship', $relNS)) {
                $kind = $link.GetAttribute('Type')
                $target = $link.GetAttribute('Target')
                if ("$kind $target" -match 'signature|customUI|/ui/extensibility') {
                    throw 'Existing signature or Ribbon relationship detected. Source unchanged.'
                }
                if ($entry.FullName -ceq $relPart -and $link.GetAttribute('Id') -eq 'rIdFigureLinkUI') {
                    throw 'FigureLink relationship ID already in use.'
                }
                if ($entry.FullName -ceq $relPart -and $kind -ceq 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument') {
                    if ($target -cnotin @('ppt/presentation.xml','/ppt/presentation.xml') -or $link.GetAttribute('TargetMode') -eq 'External') { throw 'Unexpected presentation target.' }
                    $mainCount++
                }
                if ($entry.FullName -ceq 'ppt/_rels/presentation.xml.rels' -and $kind -ceq 'http://schemas.microsoft.com/office/2006/relationships/vbaProject') {
                    if ($target -cnotin @('vbaProject.bin',"/$macroPart") -or $link.GetAttribute('TargetMode') -eq 'External') { throw 'Unexpected VBA project target.' }
                    $vbaCount++
                }
            }
        }
        if ($mainCount -ne 1 -or $vbaCount -ne 1) { throw 'Expected one presentation and one VBA project.' }
        $reader = [IO.BinaryReader]::new($zip.GetEntry($macroPart).Open())
        try {
            if ([BitConverter]::ToString($reader.ReadBytes(8)) -cne 'D0-CF-11-E0-A1-B1-1A-E1') {
                throw 'Invalid VBA compound-file header. Use a clean PowerPoint-generated add-in.'
            }
        } finally { $reader.Dispose() }
        $macroHash = Get-FigureLinkMacroHash $zip
        $rel = $rootRels.CreateElement('Relationship', $relNS)
        $rel.SetAttribute('Id', 'rIdFigureLinkUI')
        $rel.SetAttribute('Type', $ribbonRel)
        $rel.SetAttribute('Target', $ribbonPart)
        [void]$rootRels.DocumentElement.AppendChild($rel)
        $override = $types.CreateElement('Override', $typeNS)
        $override.SetAttribute('PartName', "/$ribbonPart")
        $override.SetAttribute('ContentType', 'application/xml')
        [void]$types.DocumentElement.AppendChild($override)
        Write-FigureLinkXml $zip $typePart $types
        Write-FigureLinkXml $zip $relPart $rootRels
        Write-FigureLinkXml $zip $ribbonPart $ribbon
    } finally { $zip.Dispose() }

    $buffer.Position = 0
    $verify = [IO.Compression.ZipArchive]::new($buffer, [IO.Compression.ZipArchiveMode]::Read, $true)
    try {
        if ($null -eq $verify.GetEntry($ribbonPart) -or (Get-FigureLinkMacroHash $verify) -cne $macroHash) {
            throw 'Verification failed. No add-in was written.'
        }
    } finally { $verify.Dispose() }

    # Publish a fully written file. File.Move with two arguments never replaces
    # an existing destination, including one created during this build.
    $temp = [IO.Path]::Combine([IO.Path]::GetDirectoryName($to), [IO.Path]::GetRandomFileName())
    $pending = [IO.File]::Open($temp, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
        try { $buffer.WriteTo($pending) } finally { $pending.Dispose() }
        [IO.File]::Move($temp, $to)
    } finally {
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    }
    Write-Output "Created $to. Confirm the three FigureLink callbacks in PowerPoint before use."
} finally { $buffer.Dispose() }
