; Run with makensis, then execute under Windows or an isolated Wine prefix.
; Tests the actual installer hooks, not a copy of their registration logic.
Unicode true
Target amd64-unicode
Name "KLib Reader Explorer registration tests"
OutFile "explorer-thumbnails-test.exe"
RequestExecutionLevel user
SilentInstall silent
!define MAINBINARYNAME "klib-reader"
!include "..\installer-hooks.nsh"

!macro ASSERT_VALUE ROOT KEY NAME EXPECTED MESSAGE
    ReadRegStr $9 ${ROOT} "${KEY}" "${NAME}"
    ${If} $9 != `${EXPECTED}`
        FileWrite $8 "FAIL: ${MESSAGE}: got '$9'$\r$\n"
        FileClose $8
        SetErrorLevel 1
        Quit
    ${EndIf}
!macroend

!macro ASSERT_MISSING ROOT KEY NAME MESSAGE
    ClearErrors
    ReadRegStr $9 ${ROOT} "${KEY}" "${NAME}"
    ${IfNot} ${Errors}
        FileWrite $8 "FAIL: ${MESSAGE}: got '$9'$\r$\n"
        FileClose $8
        SetErrorLevel 1
        Quit
    ${EndIf}
!macroend

!macro CHECK_EXTENSION EXT
    !insertmacro ASSERT_VALUE HKCR "${EXT}\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "" "${EXT}: thumbnails must be off by default"
    !insertmacro ASSERT_VALUE HKCR "${EXT}\ShellEx\${SHELL_PREVIEW_HANDLER}" "" "${CLSID_READEST_THUMBNAIL}" "${EXT}: previews must remain registered"
!macroend

Section
    SetRegView 64
    SetShellVarContext current
    StrCpy $INSTDIR "$TEMP\klib-explorer-registration-test"
    FileOpen $8 "$EXEDIR\explorer-thumbnails-test.log" w
    DeleteRegValue HKCU "Software\KLib Reader" "ExplorerThumbnails"

    ; A provider registered under a ProgID rather than directly on the extension.
    WriteRegStr HKCR ".epub" "" "Other.Epub"
    WriteRegStr HKCR "Other.Epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "other-provider"
    !insertmacro NSIS_HOOK_POSTINSTALL
    !insertmacro CHECK_EXTENSION ".epub"
    !insertmacro CHECK_EXTENSION ".mobi"
    !insertmacro CHECK_EXTENSION ".azw"
    !insertmacro CHECK_EXTENSION ".azw3"
    !insertmacro CHECK_EXTENSION ".kf8"
    !insertmacro CHECK_EXTENSION ".fb2"
    !insertmacro CHECK_EXTENSION ".cbz"
    !insertmacro CHECK_EXTENSION ".cbr"
    !insertmacro CHECK_EXTENSION ".pdf"
    !insertmacro ASSERT_VALUE HKCR "Other.Epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "other-provider" "ProgID provider preserved"

    FileWrite $8 "PASS: fresh install$\r$\n"
    ; Upgrade: remove only legacy Readest registrations, in either install scope.
    WriteRegStr HKCR ".epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "${CLSID_READEST_THUMBNAIL}"
    WriteRegStr HKCR ".epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "Unrelated" "keep-value"
    WriteRegStr HKCR ".epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}\Unrelated" "" "keep-subkey"
    WriteRegStr HKCR ".pdf\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "third-party-thumbnail"
    WriteRegStr HKCR ".pdf\ShellEx\${SHELL_PREVIEW_HANDLER}" "" "third-party-preview"
    !insertmacro NSIS_HOOK_POSTINSTALL
    !insertmacro CHECK_EXTENSION ".epub"
    !insertmacro ASSERT_VALUE HKCR ".pdf\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "third-party-thumbnail" "third-party thumbnail preserved on upgrade"
    !insertmacro ASSERT_VALUE HKCR ".pdf\ShellEx\${SHELL_PREVIEW_HANDLER}" "" "third-party-preview" "third-party preview preserved on upgrade"
    SetShellVarContext all
    WriteRegStr HKLM "Software\Classes\.mobi\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "${CLSID_READEST_THUMBNAIL}"
    !insertmacro NSIS_HOOK_POSTINSTALL
    !insertmacro ASSERT_VALUE HKLM "Software\Classes\.mobi\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "" "machine legacy registration removed"

    !insertmacro ASSERT_VALUE HKCR ".epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "Unrelated" "keep-value" "upgrade preserves unrelated values"
    !insertmacro ASSERT_VALUE HKCR ".epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}\Unrelated" "" "keep-subkey" "upgrade preserves unrelated subkeys"
    FileWrite $8 "PASS: upgrade$\r$\n"
    ; Explicit preference survives reinstall and never overwrites another handler.
    WriteRegDWORD HKCU "Software\KLib Reader" "ExplorerThumbnails" 1
    !insertmacro NSIS_HOOK_POSTINSTALL
    !insertmacro ASSERT_VALUE HKCU "Software\Classes\.epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "${CLSID_READEST_THUMBNAIL}" "opt-in enables user thumbnails"
    !insertmacro ASSERT_VALUE HKCR ".pdf\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "third-party-thumbnail" "opt-in preserves another provider"
    !insertmacro NSIS_HOOK_POSTINSTALL
    !insertmacro ASSERT_VALUE HKCU "Software\Classes\.epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "${CLSID_READEST_THUMBNAIL}" "opt-in survives reinstall"

    ; Disable persists across updates, including removal of per-user opt-in slots.
    WriteRegDWORD HKCU "Software\KLib Reader" "ExplorerThumbnails" 0
    ; An old machine registration can be hidden underneath the per-user opt-in.
    WriteRegStr HKLM "Software\Classes\.epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "${CLSID_READEST_THUMBNAIL}"
    !insertmacro NSIS_HOOK_POSTINSTALL
    !insertmacro ASSERT_VALUE HKLM "Software\Classes\.epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "" "upgrade removes hidden legacy machine slot"
    !insertmacro CHECK_EXTENSION ".epub"
    !insertmacro ASSERT_VALUE HKCR ".pdf\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "third-party-thumbnail" "opt-out preserves another provider"

    ; Uninstall also removes an opted-in per-user slot for a machine install.
    WriteRegDWORD HKCU "Software\KLib Reader" "ExplorerThumbnails" 1
    !insertmacro NSIS_HOOK_POSTINSTALL
    WriteRegStr HKCU "Software\Classes\.epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "UserMetadata" "keep-user-value"
    WriteRegStr HKCU "Software\Classes\.epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}\UserMetadata" "" "keep-user-subkey"
    !insertmacro NSIS_HOOK_PREUNINSTALL
    !insertmacro ASSERT_VALUE HKCU "Software\Classes\.epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "UserMetadata" "keep-user-value" "uninstall preserves unrelated user values"
    !insertmacro ASSERT_VALUE HKCU "Software\Classes\.epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}\UserMetadata" "" "keep-user-subkey" "uninstall preserves unrelated user subkeys"
    !insertmacro ASSERT_VALUE HKCU "Software\Classes\.epub\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "" "uninstall removes opted-in thumbnails"
    !insertmacro ASSERT_VALUE HKCR ".epub\ShellEx\${SHELL_PREVIEW_HANDLER}" "" "" "uninstall removes own preview"
    !insertmacro ASSERT_VALUE HKCR ".pdf\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "third-party-thumbnail" "uninstall preserves third-party thumbnail"
    !insertmacro ASSERT_VALUE HKCR ".pdf\ShellEx\${SHELL_PREVIEW_HANDLER}" "" "third-party-preview" "uninstall preserves third-party preview"
    ; KLib's first Windows build (0.12.26-1) registered under Readest's CLSID,
    ; "Readest.<ext>" classes and file names. An update removes exactly that,
    ; and keeps what a real Readest install registered.
    SetShellVarContext current
    WriteRegStr HKCR "CLSID\${OLD_KLIB_CLSID}\InprocServer32" "" "$INSTDIR\readest_thumbnail.dll"
    WriteRegStr SHCTX "${PREVIEW_HANDLERS_KEY}" "${OLD_KLIB_CLSID}" "Readest Preview Handler"
    WriteRegStr HKCR ".epub\ShellEx\${SHELL_PREVIEW_HANDLER}" "" "${OLD_KLIB_CLSID}"
    WriteRegStr HKCU "Software\Classes\.azw\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "${OLD_KLIB_CLSID}"
    WriteRegStr SHCTX "Software\Classes\Readest.pdf\shell\open\command" "" '"$INSTDIR\readest.exe" "%1"'
    WriteRegStr SHCTX "Software\Classes\.pdf\OpenWithProgids" "Readest.pdf" ""
    WriteRegStr SHCTX "Software\Classes\Readest.md\shell\open\command" "" '"C:\Program Files\Readest\readest.exe" "%1"'
    WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "Readest.md" ""
    !insertmacro NSIS_HOOK_POSTINSTALL
    !insertmacro ASSERT_MISSING HKCR "CLSID\${OLD_KLIB_CLSID}\InprocServer32" "" "build 1 CLSID removed"
    !insertmacro ASSERT_MISSING SHCTX "${PREVIEW_HANDLERS_KEY}" "${OLD_KLIB_CLSID}" "build 1 preview handler entry removed"
    !insertmacro ASSERT_VALUE HKCR ".epub\ShellEx\${SHELL_PREVIEW_HANDLER}" "" "${CLSID_READEST_THUMBNAIL}" "build 1 preview slot handed to the new CLSID"
    !insertmacro ASSERT_VALUE HKCU "Software\Classes\.azw\ShellEx\${SHELL_THUMBNAIL_HANDLER}" "" "" "build 1 user thumbnail slot removed"
    !insertmacro ASSERT_MISSING SHCTX "Software\Classes\Readest.pdf\shell\open\command" "" "build 1 Open with class removed"
    !insertmacro ASSERT_MISSING SHCTX "Software\Classes\.pdf\OpenWithProgids" "Readest.pdf" "build 1 Open with entry removed"
    !insertmacro ASSERT_VALUE SHCTX "Software\Classes\Readest.md\shell\open\command" "" '"C:\Program Files\Readest\readest.exe" "%1"' "Readest's own Open with class kept"
    !insertmacro ASSERT_VALUE SHCTX "Software\Classes\.md\OpenWithProgids" "Readest.md" "" "Readest's own Open with entry kept"
    ; A Readest installed elsewhere owns the old CLSID: leave it and its slots alone.
    WriteRegStr HKCR "CLSID\${OLD_KLIB_CLSID}\InprocServer32" "" "C:\Program Files\Readest\readest_thumbnail.dll"
    WriteRegStr HKCR ".mobi\ShellEx\${SHELL_PREVIEW_HANDLER}" "" "${OLD_KLIB_CLSID}"
    !insertmacro NSIS_HOOK_POSTINSTALL
    !insertmacro ASSERT_VALUE HKCR "CLSID\${OLD_KLIB_CLSID}\InprocServer32" "" "C:\Program Files\Readest\readest_thumbnail.dll" "Readest's CLSID kept"
    !insertmacro ASSERT_VALUE HKCR ".mobi\ShellEx\${SHELL_PREVIEW_HANDLER}" "" "${OLD_KLIB_CLSID}" "Readest's preview slot kept"
    DeleteRegKey HKCR "CLSID\${OLD_KLIB_CLSID}"
    DeleteRegValue HKCR ".mobi\ShellEx\${SHELL_PREVIEW_HANDLER}" ""
    DeleteRegKey SHCTX "Software\Classes\Readest.md"
    DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "Readest.md"
    FileWrite $8 "PASS: update from KLib build 1, Readest kept$\r$\n"
    FileWrite $8 "PASS: default off, upgrade migration, both scopes, opt-in, reinstall, opt-out, uninstall, third-party handlers$\r$\n"
    FileClose $8
SectionEnd
