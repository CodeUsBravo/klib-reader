libarchive.js 2.0.2 (https://github.com/nika-begiashvili/libarchivejs), MIT
licence (LICENSE-libarchivejs.txt): libarchive (https://libarchive.org, BSD
2-clause licence) compiled to WebAssembly, with a JavaScript wrapper.

KLib Reader uses it to read RAR, CBR and 7z archives when importing books
(src/services/klib/archives.ts). The three files are the package's dist/
files, unchanged: libarchive.js loads worker-bundle.js, which loads
libarchive.wasm, each by its address next to the other.
