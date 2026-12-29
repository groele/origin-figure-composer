Attribute VB_Name = "FigureLink"
Option Explicit

' FigureLink for Windows PowerPoint. All actions are explicitly user invoked.
' This standard module uses only the PowerPoint, Office and VBA references.
Private Const FL_TITLE As String = "FigureLink"
Private Const FL_TOLERANCE_PT As Double = 0.1
Private Const FL_EXPORT_SCALE As Double = 3#

Public Sub FLWorkbenchRibbon(control As Office.IRibbonControl)
    FLWorkbench
End Sub

Public Sub FLImportRibbon(control As Office.IRibbonControl)
    FLImport
End Sub

Public Sub FLExportRibbon(control As Office.IRibbonControl)
    FLExport
End Sub

Private Sub FLFail(ByVal details As String)
    Err.Raise vbObjectError + 701, "FigureLink", details
End Sub

Private Function FLActive() As PowerPoint.Presentation
    If Application.Windows.Count > 0 Then Set FLActive = Application.ActivePresentation
End Function

Private Function FLPick(ByVal caption As String, ByVal mask As String) As String
    Dim chooser As Office.FileDialog
    Dim localPath As String
    If Len(mask) = 0 Then
        Set chooser = Application.FileDialog(msoFileDialogFolderPicker)
    Else
        Set chooser = Application.FileDialog(msoFileDialogFilePicker)
        chooser.AllowMultiSelect = False
        chooser.Filters.Clear
        chooser.Filters.Add caption, mask
    End If
    chooser.Title = caption
    If chooser.Show <> -1 Then Exit Function
    If chooser.SelectedItems.Count <> 1 Then Exit Function
    localPath = chooser.SelectedItems(1)
    If Not (localPath Like "[A-Za-z]:\*") Or InStr(3, localPath, ":") > 0 Then
        FLFail "Choose a local Windows drive path."
    End If
    FLPick = localPath
End Function

Public Sub FLWorkbench()
    Dim deck As PowerPoint.Presentation
    Dim html As String
    On Error GoTo Failed
    Set deck = FLActive()
    If deck Is Nothing Then FLFail "Open a presentation first."
    html = FLPick("Locate the trusted Workbench.html from the toolkit", "*.html")
    If Len(html) = 0 Then Exit Sub
    If StrComp(Mid$(html, InStrRev(html, "\") + 1), "Workbench.html", vbTextCompare) <> 0 Then
        FLFail "Choose the Workbench.html file supplied with the toolkit."
    End If
    deck.FollowHyperlink Address:=html, NewWindow:=True
    Exit Sub
Failed:
    MsgBox "Could not open the workbench. " & Err.Description, vbExclamation, FL_TITLE
End Sub

Private Function FLSameSize(ByVal deck As PowerPoint.Presentation, _
                            ByVal w As Single, ByVal h As Single) As Boolean
    With deck.PageSetup
        FLSameSize = Abs(.SlideWidth - w) <= FL_TOLERANCE_PT And _
                     Abs(.SlideHeight - h) <= FL_TOLERANCE_PT
    End With
End Function

Private Function FLSize(ByVal w As Single, ByVal h As Single) As String
    FLSize = Format$(w * 25.4 / 72, "0.00") & " x " & Format$(h * 25.4 / 72, "0.00") & " mm"
End Function

Public Sub FLImport()
    Dim target As PowerPoint.Presentation
    Dim existing As PowerPoint.Presentation
    Dim probe As PowerPoint.Presentation
    Dim filePath As String, notice As String, failure As String
    Dim w As Single, h As Single
    Dim n As Long, first As Long, added As Long, i As Long
    Dim shapeCounts() As Long
    Dim needNew As Boolean, inserting As Boolean
    On Error GoTo Failed

    Set target = FLActive()
    filePath = FLPick("Select a trusted FigureLink PPTX", "*.pptx")
    If Len(filePath) = 0 Then Exit Sub
    If LCase$(Right$(filePath, 5)) <> ".pptx" Then FLFail "Only .pptx files are supported."
    For Each existing In Application.Presentations
        If StrComp(existing.FullName, filePath, vbTextCompare) = 0 Then
            FLFail "The source file is already open. Close it or choose a different file."
        End If
    Next existing

    ' Inspect a separate, read-only, windowless copy. Never close a user deck.
    Set probe = Application.Presentations.Open(FileName:=filePath, ReadOnly:=msoTrue, _
                                             Untitled:=msoTrue, WithWindow:=msoFalse)
    w = probe.PageSetup.SlideWidth
    h = probe.PageSetup.SlideHeight
    n = probe.Slides.Count
    If n = 0 Then FLFail "The source contains no slides."
    ReDim shapeCounts(1 To n)
    For i = 1 To n
        shapeCounts(i) = probe.Slides(i).Shapes.Count
    Next i
    probe.Close
    Set probe = Nothing

    needNew = True
    If Not target Is Nothing Then
        If target.ReadOnly = msoFalse Then needNew = Not FLSameSize(target, w, h)
    End If
    If needNew Then
        notice = "No editable presentation matches the source size (" & FLSize(w, h) & ")." & _
                 vbCrLf & "Create a new presentation at that size and import " & n & " slide(s)?"
        If MsgBox(notice, vbQuestion Or vbYesNo Or vbDefaultButton2, FL_TITLE) <> vbYes Then Exit Sub
        Set target = Application.Presentations.Add(WithWindow:=msoTrue)
        target.PageSetup.SlideWidth = w
        target.PageSetup.SlideHeight = h
    End If
    If Not FLSameSize(target, w, h) Then FLFail "PowerPoint could not match the source dimensions."

    ' PowerPoint inserts actual slides and their separate objects, not screenshots.
    first = target.Slides.Count
    inserting = True
    added = target.Slides.InsertFromFile(filePath, first)
    If added <> n Or target.Slides.Count <> first + n Then FLFail "Unexpected imported slide count."
    For i = 1 To n
        If target.Slides(first + i).Shapes.Count <> shapeCounts(i) Then
            FLFail "Shape count changed on imported slide " & CStr(i) & "."
        End If
    Next i
    inserting = False
    MsgBox "Appended " & added & " slide(s) to " & target.Name & "." & vbCrLf & _
           "Review the layout and fonts before saving.", vbInformation, FL_TITLE
    Exit Sub
Failed:
    failure = Err.Description
    On Error Resume Next
    If Not probe Is Nothing Then probe.Close
    On Error GoTo 0
    If inserting Then failure = failure & vbCrLf & "Check slides after position " & first & " before saving."
    MsgBox "Import failed. " & failure, vbExclamation, FL_TITLE
End Sub

Private Function FLAfter(ByVal a As PowerPoint.Shape, ByVal b As PowerPoint.Shape) As Boolean
    ' PowerPoint supplies coordinates in points. The last tie breaker is back-to-front.
    If a.Top <> b.Top Then
        FLAfter = a.Top > b.Top
    ElseIf a.Left <> b.Left Then
        FLAfter = a.Left > b.Left
    Else
        FLAfter = a.ZOrderPosition > b.ZOrderPosition
    End If
End Function

Private Function FLNewFolder(ByVal parent As String) As String
    Dim base As String, candidate As String
    Dim serial As Long
    If Right$(parent, 1) <> "\" Then parent = parent & "\"
    base = parent & "FigureLink_" & Format$(Now, "yyyymmdd_hhnnss")
    For serial = 0 To 999
        candidate = base
        If serial > 0 Then candidate = base & "_" & Format$(serial, "000")
        If Len(Dir$(candidate, vbDirectory Or vbReadOnly Or vbHidden Or vbSystem)) = 0 Then
            ' MkDir itself must succeed. Never reuse a folder, even after a race.
            MkDir candidate
            FLNewFolder = candidate
            Exit Function
        End If
    Next serial
    FLFail "Could not allocate a new export directory."
End Function

Public Sub FLExport()
    Dim deck As PowerPoint.Presentation
    Dim picked As PowerPoint.ShapeRange
    Dim ordered() As PowerPoint.Shape
    Dim item As PowerPoint.Shape
    Dim n As Long, i As Long, j As Long, completed As Long
    Dim parent As String, folder As String, digits As String
    Dim destination As String, pending As String, failure As String
    Dim scaleW As Long, scaleH As Long
    On Error GoTo Failed
    Set deck = FLActive()
    If deck Is Nothing Then FLFail "Open a presentation and select one or more objects."
    If Application.ActiveWindow.Selection.Type <> ppSelectionShapes Then
        FLFail "Select whole pictures, charts, shapes or groups on one slide, not text."
    End If
    Set picked = Application.ActiveWindow.Selection.ShapeRange
    n = picked.Count
    If n < 1 Then FLFail "Choose one or more objects on the current slide."
    ReDim ordered(1 To n)
    For i = 1 To n
        Set item = picked.Item(i)
        j = i
        Do While j > 1
            If Not FLAfter(ordered(j - 1), item) Then Exit Do
            Set ordered(j) = ordered(j - 1)
            j = j - 1
        Loop
        Set ordered(j) = item
    Next i

    parent = FLPick("Choose a parent folder for a new PNG export", "")
    If Len(parent) = 0 Then Exit Sub
    folder = FLNewFolder(parent)
    digits = String$(Len(CStr(n)), "0")
    If Len(digits) < 2 Then digits = "00"
    ' Use the same requested scale on both axes relative to the slide.
    ' A larger output cannot restore detail missing from an embedded raster.
    scaleW = CLng(deck.PageSetup.SlideWidth * FL_EXPORT_SCALE)
    scaleH = CLng(deck.PageSetup.SlideHeight * FL_EXPORT_SCALE)
    For i = 1 To n
        destination = folder & "\" & Format$(i, digits) & ".png"
        pending = folder & "\writing_" & Format$(i, digits) & ".png"
        If Len(Dir$(destination, vbReadOnly Or vbHidden Or vbSystem Or vbDirectory)) <> 0 Then
            FLFail "A numbered image already exists."
        End If
        If Len(Dir$(pending, vbReadOnly Or vbHidden Or vbSystem Or vbDirectory)) <> 0 Then
            FLFail "A temporary file already exists."
        End If
        ordered(i).Export pending, ppShapeFormatPNG, scaleW, scaleH, ppRelativeToSlide
        If FileLen(pending) < 33 Then FLFail "PowerPoint returned an incomplete image."
        ' Name refuses to replace a destination created by another process.
        Name pending As destination
        completed = i
    Next i
    MsgBox "Exported " & completed & " PNG file(s) to:" & vbCrLf & folder & vbCrLf & _
           "Add the numbered images to the workbench in order.", vbInformation, FL_TITLE
    Exit Sub
Failed:
    failure = Err.Description
    If Len(folder) > 0 Then
        failure = failure & vbCrLf & "Completed " & completed & " of " & n & " in:" & vbCrLf & folder & _
                  vbCrLf & "Keep numbered PNG files only. Check any writing_ file separately."
    End If
    MsgBox "Export stopped. " & failure, vbExclamation, FL_TITLE
End Sub
