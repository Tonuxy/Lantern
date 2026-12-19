/* Safe, dependency-free syntax highlighting.
   Everything is escaped first, so highlighted HTML can only contain the spans made here.
   Works on whole code blocks (stateful across lines) and on single diff lines. */
(function () {
  'use strict';
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const span = (cls, text) => (text === '' ? '' : '<span class="' + cls + '">' + esc(text) + '</span>');
  const words = s => s.trim().split(/\s+/);
  const set = s => new Set(Array.isArray(s) ? s : words(s));

  // ------------------------------------------------------------ language specs

  const PY_KW = 'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case';
  const PY_BI = 'abs all any ascii bin bool bytearray bytes callable chr classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print property range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip self cls Exception ValueError TypeError KeyError IndexError RuntimeError OSError NotImplementedError StopIteration';

  const RUST_KW = 'as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while';
  const RUST_BI = 'i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box Rc Arc HashMap HashSet BTreeMap VecDeque Some None Ok Err Clone Copy Debug Default Send Sync Display Iterator Into From AsRef AsMut PartialEq Eq PartialOrd Ord Hash';

  const C_KW = 'alignas alignof auto bool break case catch char class const constexpr const_cast continue decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept nullptr operator private protected public register reinterpret_cast return short signed sizeof static static_assert static_cast struct switch template this throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while';
  const C_BI = 'int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t size_t ssize_t ptrdiff_t intptr_t uintptr_t FILE NULL std string vector map set unordered_map shared_ptr unique_ptr weak_ptr cout cin cerr endl printf scanf malloc free memcpy memset strlen strcmp';

  const JS_KW = 'as async await break case catch class const continue debugger default delete do else export extends finally for from function get if import in instanceof let new of return set static super switch this throw try typeof var void while with yield interface type enum implements namespace declare abstract readonly public private protected override satisfies keyof infer is asserts';
  const JS_LIT = 'true false null undefined NaN Infinity';
  const JS_BI = 'Array Object String Number Boolean Symbol BigInt Math JSON Date RegExp Promise Map Set WeakMap WeakSet Error TypeError RangeError console window document require module exports process setTimeout setInterval clearTimeout clearInterval fetch parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent globalThis localStorage sessionStorage';

  const CS_KW = 'abstract as async await base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using var virtual void volatile while yield record init get set';
  const CS_BI = 'Console String Int32 Int64 Double Boolean List Dictionary Task Exception Math DateTime Guid Convert Array Enumerable Linq';

  const SQL_KW = 'select from where insert into values update set delete create table alter drop index view join inner left right outer full cross on as and or not null is in like between group by order having limit offset distinct union all case when then else end primary key foreign references default unique check exists begin commit rollback transaction asc desc count sum avg min max if replace truncate';
  const SQL_BI = 'int integer bigint smallint varchar nvarchar text char date datetime timestamp boolean decimal numeric float real blob';

  const SH_KW = 'if then else elif fi for while until do done case esac in function return exit local export readonly declare typeset unset shift break continue select time source alias set eval exec trap';
  const SH_BI = 'echo cd ls cat grep egrep sed awk printf read mkdir rmdir rm cp mv pwd chmod chown curl wget git npm npx node python python3 cargo sudo apt brew find xargs sort uniq head tail touch test';

  const PS_KW = 'if else elseif switch foreach for while do until break continue return function param begin process end try catch finally throw filter class enum using in not and or';
  const PS_BI = 'Write-Host Write-Output Write-Error Get-ChildItem Get-Content Set-Content Add-Content Out-File New-Item Remove-Item Copy-Item Move-Item Rename-Item Test-Path Get-Location Set-Location Select-Object Where-Object ForEach-Object Sort-Object Measure-Object Invoke-WebRequest Start-Process Stop-Process Get-Process python py node npm cargo';
  const PS_LIT = '$true $false $null';

  function base(extra) {
    return Object.assign({
      kwSet: new Set(), litSet: new Set(), biSet: new Set(),
      line: null, block: null, str: null, multilineStr: null,
      ci: false, identDash: false, typeCase: false, propColon: false, macros: false, preproc: false,
    }, extra);
  }

  const SPECS = {
    python: base({
      line: [['#', false]], block: [['"""', '"""', 'str'], ["'''", "'''", 'str']],
      str: ['"', "'"], kwSet: set(PY_KW), litSet: set('True False None'), biSet: set(PY_BI),
    }),
    rust: base({
      line: [['//', false]], block: [['/*', '*/', 'com']],
      str: ['"'], kwSet: set(RUST_KW), litSet: set('true false'), biSet: set(RUST_BI),
      typeCase: true, macros: true,
    }),
    cpp: base({
      line: [['//', false]], block: [['/*', '*/', 'com']], str: ['"', "'"],
      kwSet: set(C_KW), litSet: set('true false nullptr NULL'), biSet: set(C_BI), preproc: true, typeCase: true,
    }),
    c: base({
      line: [['//', false]], block: [['/*', '*/', 'com']], str: ['"', "'"],
      kwSet: set(C_KW), litSet: set('true false nullptr NULL'), biSet: set(C_BI), preproc: true,
    }),
    csharp: base({
      line: [['//', false]], block: [['/*', '*/', 'com']], str: ['"', "'"],
      kwSet: set(CS_KW), litSet: set('true false null'), biSet: set(CS_BI), preproc: true, typeCase: true,
    }),
    java: base({
      line: [['//', false]], block: [['/*', '*/', 'com']], str: ['"', "'"],
      kwSet: set('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while var record sealed permits yield true false null'),
      litSet: set('true false null'),
      biSet: set('String Integer Long Double Boolean Object List Map Set ArrayList HashMap System Math Exception RuntimeException'),
      typeCase: true,
    }),
    go: base({
      line: [['//', false]], block: [['/*', '*/', 'com']], str: ['"', '`'], multilineStr: ['`'],
      kwSet: set('break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var'),
      litSet: set('true false nil iota'),
      biSet: set('bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr append cap close complex copy delete imag len make new panic print println real recover fmt os strings strconv errors time sort sync context http'),
      typeCase: true,
    }),
    javascript: base({
      line: [['//', false]], block: [['/*', '*/', 'com']], str: ['"', "'", '`'], multilineStr: ['`'],
      kwSet: set(JS_KW), litSet: set(JS_LIT), biSet: set(JS_BI), typeCase: true,
    }),
    typescript: base({
      line: [['//', false]], block: [['/*', '*/', 'com']], str: ['"', "'", '`'], multilineStr: ['`'],
      kwSet: set(JS_KW + ' string number boolean any unknown never void object bigint symbol'), litSet: set(JS_LIT),
      biSet: set(JS_BI + ' Record Partial Required Readonly Pick Omit Exclude Extract ReturnType Awaited'), typeCase: true,
    }),
    json: base({
      str: ['"'], litSet: set('true false null'), keyStrings: true,
    }),
    css: base({
      block: [['/*', '*/', 'com']], str: ['"', "'"], identDash: true,
      kwSet: set('@media @import @keyframes @font-face @supports @charset @namespace @layer @container @property'),
      litSet: set('none auto inherit initial unset revert transparent currentColor important'),
      biSet: set('px em rem vh vw vmin vmax s ms deg rad turn fr ch ex cm mm in pt pc'),
      numRe: /^(?:\d[\d.]*(?:px|em|rem|vh|vw|vmin|vmax|%|s|ms|deg|rad|turn|fr|ch|ex|cm|mm|in|pt|pc)?)/i,
    }),
    sql: base({
      line: [['--', false]], block: [['/*', '*/', 'com']], str: ["'", '"'], ci: true,
      kwSet: set(SQL_KW), litSet: set('null true false'), biSet: set(SQL_BI),
    }),
    bash: base({
      line: [['#', false]], str: ['"', "'"], kwSet: set(SH_KW), litSet: set('true false'), biSet: set(SH_BI),
    }),
    powershell: base({
      line: [['#', true]], block: [['<#', '#>', 'com']], str: ['"', "'"], ci: true, dashWord: true, identDash: true,
      kwSet: set(PS_KW), litSet: set(PS_LIT), biSet: set(PS_BI.toLowerCase()),
    }),
    toml: base({
      line: [['#', false]], block: [['"""', '"""', 'str'], ["'''", "'''", 'str']], str: ['"', "'"], noEscape: true,
      litSet: set('true false'), propColon: true, identDash: true,
    }),
    ini: base({
      line: [['#', false], [';', false]], str: ['"', "'"], litSet: set('true false yes no on off'), propColon: true, identDash: true,
    }),
    yaml: base({
      line: [['#', true]], str: ['"', "'"], litSet: set('true false null yes no on off ~'), propColon: true, identDash: true,
    }),
    dockerfile: base({
      line: [['#', false]], str: ['"', "'"],
      kwSet: set('FROM RUN CMD LABEL MAINTAINER EXPOSE ENV ADD COPY ENTRYPOINT VOLUME USER WORKDIR ARG ONBUILD STOPSIGNAL HEALTHCHECK SHELL AS'),
      ci: true,
    }),
    php: base({
      line: [['//', false], ['#', false]], block: [['/*', '*/', 'com']], str: ['"', "'"],
      kwSet: set('abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield true false null'),
      litSet: set('true false null'), biSet: set('echo print isset unset empty count strlen array_map array_filter json_encode json_decode sprintf printf str_replace explode implode'), typeCase: true,
    }),
    ruby: base({
      line: [['#', false]], str: ['"', "'"], kwSet: set('alias and begin break case class def defined? do else elsif end ensure false for if in module next nil not or redo rescue retry return self super then true undef unless until when while yield require require_relative attr_accessor attr_reader attr_writer puts print p raise lambda proc'), litSet: set('true false nil self'), biSet: set('String Integer Float Array Hash Symbol Proc Range Regexp'),
    }),
    swift: base({
      line: [['//', false]], block: [['/*', '*/', 'com']], str: ['"'],
      kwSet: set('associatedtype class deinit enum extension fileprivate func import init inout internal let open operator private protocol public static struct subscript typealias var break case continue default defer do else fallthrough for guard if in repeat return switch where while as catch false is nil rethrows super self Self throw throws true try async await some any'),
      litSet: set('true false nil self Self'), biSet: set('String Int Double Float Bool Array Dictionary Set Optional Result Error Void'), typeCase: true,
    }),
    kotlin: base({
      line: [['//', false]], block: [['/*', '*/', 'com']], str: ['"'], multilineStr: ['"'],
      kwSet: set('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while by catch constructor delegate dynamic field file finally get import init param property receiver set setparam where actual abstract annotation companion const crossinline data enum expect external final infix inline inner internal lateinit noinline open operator out override private protected public reified sealed suspend tailrec vararg'),
      litSet: set('true false null'), biSet: set('String Int Long Double Float Boolean Array List Map Set MutableList MutableMap Pair Triple Unit Any Nothing'), typeCase: true,
    }),
    lua: base({
      line: [['--', false]], block: [['--[[', ']]', 'com']], str: ['"', "'"],
      kwSet: set('and break do else elseif end false for function goto if in local nil not or repeat return then true until while'), litSet: set('true false nil'),
      biSet: set('print pairs ipairs require table string math io os tonumber tostring type setmetatable getmetatable pcall'),
    }),
  };

  // name, short badge, badge colour, aliases
  const INFO = {
    python: ['Python', 'PY', '#3572a5', 'py python python3 pythonw pyw gyp'],
    rust: ['Rust', 'RS', '#b7410e', 'rs rust'],
    cpp: ['C++', 'C++', '#00599c', 'cpp c++ cxx cc hpp hxx hh c++'],
    c: ['C', 'C', '#4b5563', 'c h'],
    csharp: ['C#', 'C#', '#6b21a8', 'cs csharp c# csx'],
    java: ['Java', 'JAVA', '#9a3412', 'java'],
    go: ['Go', 'GO', '#007d9c', 'go golang'],
    javascript: ['JavaScript', 'JS', '#8a6d00', 'js javascript jsx mjs cjs node'],
    typescript: ['TypeScript', 'TS', '#2b5fb8', 'ts typescript tsx'],
    json: ['JSON', 'JSON', '#4b5563', 'json jsonc jsonl'],
    css: ['CSS', 'CSS', '#2965f1', 'css scss sass less'],
    sql: ['SQL', 'SQL', '#6d28d9', 'sql sqlite mysql postgres psql'],
    bash: ['Shell', 'SH', '#166534', 'sh bash zsh shell console terminal fish'],
    powershell: ['PowerShell', 'PS', '#1e3a8a', 'ps1 powershell pwsh ps posh'],
    toml: ['TOML', 'TOML', '#7c5c00', 'toml'],
    ini: ['INI', 'INI', '#4b5563', 'ini cfg conf properties editorconfig'],
    yaml: ['YAML', 'YAML', '#7c5c00', 'yaml yml'],
    dockerfile: ['Dockerfile', 'DOCKER', '#1d4ed8', 'dockerfile docker'],
    php: ['PHP', 'PHP', '#4338ca', 'php'],
    ruby: ['Ruby', 'RB', '#9f1239', 'rb ruby'],
    swift: ['Swift', 'SWIFT', '#b45309', 'swift'],
    kotlin: ['Kotlin', 'KT', '#6d28d9', 'kt kts kotlin'],
    lua: ['Lua', 'LUA', '#1e40af', 'lua'],
    html: ['HTML', 'HTML', '#c2410c', 'html htm xhtml vue svelte'],
    xml: ['XML', 'XML', '#4b5563', 'xml svg xaml csproj plist'],
    markdown: ['Markdown', 'MD', '#374151', 'md markdown mdx'],
    batch: ['Batch', 'BAT', '#4b5563', 'bat cmd batch'],
    text: ['Text', 'TXT', '#6b7280', 'text txt plain plaintext log output'],
  };

  // Real brand marks (Simple Icons, CC0) for the supported languages. They are drawn in
  // the language colour on warm themes and in grey on the modern themes (see styles.css).
  const LOGOS = /*__LOGOS__*/{"python":"M14.25.18l.9.2.73.26.59.3.45.32.34.34.25.34.16.33.1.3.04.26.02.2-.01.13V8.5l-.05.63-.13.55-.21.46-.26.38-.3.31-.33.25-.35.19-.35.14-.33.1-.3.07-.26.04-.21.02H8.77l-.69.05-.59.14-.5.22-.41.27-.33.32-.27.35-.2.36-.15.37-.1.35-.07.32-.04.27-.02.21v3.06H3.17l-.21-.03-.28-.07-.32-.12-.35-.18-.36-.26-.36-.36-.35-.46-.32-.59-.28-.73-.21-.88-.14-1.05-.05-1.23.06-1.22.16-1.04.24-.87.32-.71.36-.57.4-.44.42-.33.42-.24.4-.16.36-.1.32-.05.24-.01h.16l.06.01h8.16v-.83H6.18l-.01-2.75-.02-.37.05-.34.11-.31.17-.28.25-.26.31-.23.38-.2.44-.18.51-.15.58-.12.64-.1.71-.06.77-.04.84-.02 1.27.05zm-6.3 1.98l-.23.33-.08.41.08.41.23.34.33.22.41.09.41-.09.33-.22.23-.34.08-.41-.08-.41-.23-.33-.33-.22-.41-.09-.41.09zm13.09 3.95l.28.06.32.12.35.18.36.27.36.35.35.47.32.59.28.73.21.88.14 1.04.05 1.23-.06 1.23-.16 1.04-.24.86-.32.71-.36.57-.4.45-.42.33-.42.24-.4.16-.36.09-.32.05-.24.02-.16-.01h-8.22v.82h5.84l.01 2.76.02.36-.05.34-.11.31-.17.29-.25.25-.31.24-.38.2-.44.17-.51.15-.58.13-.64.09-.71.07-.77.04-.84.01-1.27-.04-1.07-.14-.9-.2-.73-.25-.59-.3-.45-.33-.34-.34-.25-.34-.16-.33-.1-.3-.04-.25-.02-.2.01-.13v-5.34l.05-.64.13-.54.21-.46.26-.38.3-.32.33-.24.35-.2.35-.14.33-.1.3-.06.26-.04.21-.02.13-.01h5.84l.69-.05.59-.14.5-.21.41-.28.33-.32.27-.35.2-.36.15-.36.1-.35.07-.32.04-.28.02-.21V6.07h2.09l.14.01zm-6.47 14.25l-.23.33-.08.41.08.41.23.33.33.23.41.08.41-.08.33-.23.23-.33.08-.41-.08-.41-.23-.33-.33-.23-.41-.08-.41.08z","rust":"M23.8346 11.7033l-1.0073-.6236a13.7268 13.7268 0 00-.0283-.2936l.8656-.8069a.3483.3483 0 00-.1154-.578l-1.1066-.414a8.4958 8.4958 0 00-.087-.2856l.6904-.9587a.3462.3462 0 00-.2257-.5446l-1.1663-.1894a9.3574 9.3574 0 00-.1407-.2622l.49-1.0761a.3437.3437 0 00-.0274-.3361.3486.3486 0 00-.3006-.154l-1.1845.0416a6.7444 6.7444 0 00-.1873-.2268l.2723-1.153a.3472.3472 0 00-.417-.4172l-1.1532.2724a14.0183 14.0183 0 00-.2278-.1873l.0415-1.1845a.3442.3442 0 00-.49-.328l-1.076.491c-.0872-.0476-.1742-.0952-.2623-.1407l-.1903-1.1673A.3483.3483 0 0016.256.955l-.9597.6905a8.4867 8.4867 0 00-.2855-.086l-.414-1.1066a.3483.3483 0 00-.5781-.1154l-.8069.8666a9.2936 9.2936 0 00-.2936-.0284L12.2946.1683a.3462.3462 0 00-.5892 0l-.6236 1.0073a13.7383 13.7383 0 00-.2936.0284L9.9803.3374a.3462.3462 0 00-.578.1154l-.4141 1.1065c-.0962.0274-.1903.0567-.2855.086L7.744.955a.3483.3483 0 00-.5447.2258L7.009 2.348a9.3574 9.3574 0 00-.2622.1407l-1.0762-.491a.3462.3462 0 00-.49.328l.0416 1.1845a7.9826 7.9826 0 00-.2278.1873L3.8413 3.425a.3472.3472 0 00-.4171.4171l.2713 1.1531c-.0628.075-.1255.1509-.1863.2268l-1.1845-.0415a.3462.3462 0 00-.328.49l.491 1.0761a9.167 9.167 0 00-.1407.2622l-1.1662.1894a.3483.3483 0 00-.2258.5446l.6904.9587a13.303 13.303 0 00-.087.2855l-1.1065.414a.3483.3483 0 00-.1155.5781l.8656.807a9.2936 9.2936 0 00-.0283.2935l-1.0073.6236a.3442.3442 0 000 .5892l1.0073.6236c.008.0982.0182.1964.0283.2936l-.8656.8079a.3462.3462 0 00.1155.578l1.1065.4141c.0273.0962.0567.1914.087.2855l-.6904.9587a.3452.3452 0 00.2268.5447l1.1662.1893c.0456.088.0922.1751.1408.2622l-.491 1.0762a.3462.3462 0 00.328.49l1.1834-.0415c.0618.0769.1235.1528.1873.2277l-.2713 1.1541a.3462.3462 0 00.4171.4161l1.153-.2713c.075.0638.151.1255.2279.1863l-.0415 1.1845a.3442.3442 0 00.49.327l1.0761-.49c.087.0486.1741.0951.2622.1407l.1903 1.1662a.3483.3483 0 00.5447.2268l.9587-.6904a9.299 9.299 0 00.2855.087l.414 1.1066a.3452.3452 0 00.5781.1154l.8079-.8656c.0972.0111.1954.0203.2936.0294l.6236 1.0073a.3472.3472 0 00.5892 0l.6236-1.0073c.0982-.0091.1964-.0183.2936-.0294l.8069.8656a.3483.3483 0 00.578-.1154l.4141-1.1066a8.4626 8.4626 0 00.2855-.087l.9587.6904a.3452.3452 0 00.5447-.2268l.1903-1.1662c.088-.0456.1751-.0931.2622-.1407l1.0762.49a.3472.3472 0 00.49-.327l-.0415-1.1845a6.7267 6.7267 0 00.2267-.1863l1.1531.2713a.3472.3472 0 00.4171-.416l-.2713-1.1542c.0628-.0749.1255-.1508.1863-.2278l1.1845.0415a.3442.3442 0 00.328-.49l-.49-1.076c.0475-.0872.0951-.1742.1407-.2623l1.1662-.1893a.3483.3483 0 00.2258-.5447l-.6904-.9587.087-.2855 1.1066-.414a.3462.3462 0 00.1154-.5781l-.8656-.8079c.0101-.0972.0202-.1954.0283-.2936l1.0073-.6236a.3442.3442 0 000-.5892zm-6.7413 8.3551a.7138.7138 0 01.2986-1.396.714.714 0 11-.2997 1.396zm-.3422-2.3142a.649.649 0 00-.7715.5l-.3573 1.6685c-1.1035.501-2.3285.7795-3.6193.7795a8.7368 8.7368 0 01-3.6951-.814l-.3574-1.6684a.648.648 0 00-.7714-.499l-1.473.3158a8.7216 8.7216 0 01-.7613-.898h7.1676c.081 0 .1356-.0141.1356-.088v-2.536c0-.074-.0536-.0881-.1356-.0881h-2.0966v-1.6077h2.2677c.2065 0 1.1065.0587 1.394 1.2088.0901.3533.2875 1.5044.4232 1.8729.1346.413.6833 1.2381 1.2685 1.2381h3.5716a.7492.7492 0 00.1296-.0131 8.7874 8.7874 0 01-.8119.9526zM6.8369 20.024a.714.714 0 11-.2997-1.396.714.714 0 01.2997 1.396zM4.1177 8.9972a.7137.7137 0 11-1.304.5791.7137.7137 0 011.304-.579zm-.8352 1.9813l1.5347-.6824a.65.65 0 00.33-.8585l-.3158-.7147h1.2432v5.6025H3.5669a8.7753 8.7753 0 01-.2834-3.348zm6.7343-.5437V8.7836h2.9601c.153 0 1.0792.1772 1.0792.8697 0 .575-.7107.7815-1.2948.7815zm10.7574 1.4862c0 .2187-.008.4363-.0243.651h-.9c-.09 0-.1265.0586-.1265.1477v.413c0 .973-.5487 1.1846-1.0296 1.2382-.4576.0517-.9648-.1913-1.0275-.4717-.2704-1.5186-.7198-1.8436-1.4305-2.4034.8817-.5599 1.799-1.386 1.799-2.4915 0-1.1936-.819-1.9458-1.3769-2.3153-.7825-.5163-1.6491-.6195-1.883-.6195H5.4682a8.7651 8.7651 0 014.907-2.7699l1.0974 1.151a.648.648 0 00.9182.0213l1.227-1.1743a8.7753 8.7753 0 016.0044 4.2762l-.8403 1.8982a.652.652 0 00.33.8585l1.6178.7188c.0283.2875.0425.577.0425.8717zm-9.3006-9.5993a.7128.7128 0 11.984 1.0316.7137.7137 0 01-.984-1.0316zm8.3389 6.71a.7107.7107 0 01.9395-.3625.7137.7137 0 11-.9405.3635z","cpp":"M22.394 6c-.167-.29-.398-.543-.652-.69L12.926.22c-.509-.294-1.34-.294-1.848 0L2.26 5.31c-.508.293-.923 1.013-.923 1.6v10.18c0 .294.104.62.271.91.167.29.398.543.652.69l8.816 5.09c.508.293 1.34.293 1.848 0l8.816-5.09c.254-.147.485-.4.652-.69.167-.29.27-.616.27-.91V6.91c.003-.294-.1-.62-.268-.91zM12 19.11c-3.92 0-7.109-3.19-7.109-7.11 0-3.92 3.19-7.11 7.11-7.11a7.133 7.133 0 016.156 3.553l-3.076 1.78a3.567 3.567 0 00-3.08-1.78A3.56 3.56 0 008.444 12 3.56 3.56 0 0012 15.555a3.57 3.57 0 003.08-1.778l3.078 1.78A7.135 7.135 0 0112 19.11zm7.11-6.715h-.79v.79h-.79v-.79h-.79v-.79h.79v-.79h.79v.79h.79zm2.962 0h-.79v.79h-.79v-.79h-.79v-.79h.79v-.79h.79v.79h.79z","c":"M16.5921 9.1962s-.354-3.298-3.627-3.39c-3.2741-.09-4.9552 2.474-4.9552 6.14 0 3.6651 1.858 6.5972 5.0451 6.5972 3.184 0 3.5381-3.665 3.5381-3.665l6.1041.365s.36 3.31-2.196 5.836c-2.552 2.5241-5.6901 2.9371-7.8762 2.9201-2.19-.017-5.2261.034-8.1602-2.97-2.938-3.0101-3.436-5.9302-3.436-8.8002 0-2.8701.556-6.6702 4.047-9.5502C7.444.72 9.849 0 12.254 0c10.0422 0 10.7172 9.2602 10.7172 9.2602z","csharp":"M1.194 7.543v8.913c0 1.103.588 2.122 1.544 2.674l7.718 4.456a3.086 3.086 0 0 0 3.088 0l7.718-4.456a3.087 3.087 0 0 0 1.544-2.674V7.543a3.084 3.084 0 0 0-1.544-2.673L13.544.414a3.086 3.086 0 0 0-3.088 0L2.738 4.87a3.085 3.085 0 0 0-1.544 2.673Zm5.403 2.914v3.087a.77.77 0 0 0 .772.772.773.773 0 0 0 .772-.772.773.773 0 0 1 1.317-.546.775.775 0 0 1 .226.546 2.314 2.314 0 1 1-4.631 0v-3.087c0-.615.244-1.203.679-1.637a2.312 2.312 0 0 1 3.274 0c.434.434.678 1.023.678 1.637a.769.769 0 0 1-.226.545.767.767 0 0 1-1.091 0 .77.77 0 0 1-.226-.545.77.77 0 0 0-.772-.772.771.771 0 0 0-.772.772Zm12.35 3.087a.77.77 0 0 1-.772.772h-.772v.772a.773.773 0 0 1-1.544 0v-.772h-1.544v.772a.773.773 0 0 1-1.317.546.775.775 0 0 1-.226-.546v-.772H12a.771.771 0 1 1 0-1.544h.772v-1.543H12a.77.77 0 1 1 0-1.544h.772v-.772a.773.773 0 0 1 1.317-.546.775.775 0 0 1 .226.546v.772h1.544v-.772a.773.773 0 0 1 1.544 0v.772h.772a.772.772 0 0 1 0 1.544h-.772v1.543h.772a.776.776 0 0 1 .772.772Zm-3.088-2.315h-1.544v1.543h1.544v-1.543Z","java":"M8.851 18.56s-.917.534.653.714c1.902.218 2.874.187 4.969-.211 0 0 .552.346 1.321.646-4.699 2.013-10.633-.118-6.943-1.149M8.276 15.933s-1.028.761.542.924c2.032.209 3.636.227 6.413-.308 0 0 .384.389.987.602-5.679 1.661-12.007.13-7.942-1.218M13.116 11.475c1.158 1.333-.304 2.533-.304 2.533s2.939-1.518 1.589-3.418c-1.261-1.772-2.228-2.652 3.007-5.688 0-.001-8.216 2.051-4.292 6.573M19.33 20.504s.679.559-.747.991c-2.712.822-11.288 1.069-13.669.033-.856-.373.75-.89 1.254-.998.527-.114.828-.093.828-.093-.953-.671-6.156 1.317-2.643 1.887 9.58 1.553 17.462-.7 14.977-1.82M9.292 13.21s-4.362 1.036-1.544 1.412c1.189.159 3.561.123 5.77-.062 1.806-.152 3.618-.477 3.618-.477s-.637.272-1.098.587c-4.429 1.165-12.986.623-10.522-.568 2.082-1.006 3.776-.892 3.776-.892M17.116 17.584c4.503-2.34 2.421-4.589.968-4.285-.355.074-.515.138-.515.138s.132-.207.385-.297c2.875-1.011 5.086 2.981-.928 4.562 0-.001.07-.062.09-.118M14.401 0s2.494 2.494-2.365 6.33c-3.896 3.077-.888 4.832-.001 6.836-2.274-2.053-3.943-3.858-2.824-5.539 1.644-2.469 6.197-3.665 5.19-7.627M9.734 23.924c4.322.277 10.959-.153 11.116-2.198 0 0-.302.775-3.572 1.391-3.688.694-8.239.613-10.937.168 0-.001.553.457 3.393.639","go":"M1.811 10.231c-.047 0-.058-.023-.035-.059l.246-.315c.023-.035.081-.058.128-.058h4.172c.046 0 .058.035.035.07l-.199.303c-.023.036-.082.07-.117.07zM.047 11.306c-.047 0-.059-.023-.035-.058l.245-.316c.023-.035.082-.058.129-.058h5.328c.047 0 .07.035.058.07l-.093.28c-.012.047-.058.07-.105.07zm2.828 1.075c-.047 0-.059-.035-.035-.07l.163-.292c.023-.035.07-.07.117-.07h2.337c.047 0 .07.035.07.082l-.023.28c0 .047-.047.082-.082.082zm12.129-2.36c-.736.187-1.239.327-1.963.514-.176.046-.187.058-.34-.117-.174-.199-.303-.327-.548-.444-.737-.362-1.45-.257-2.115.175-.795.514-1.204 1.274-1.192 2.22.011.935.654 1.706 1.577 1.835.795.105 1.46-.175 1.987-.77.105-.13.198-.27.315-.434H10.47c-.245 0-.304-.152-.222-.35.152-.362.432-.97.596-1.274a.315.315 0 01.292-.187h4.253c-.023.316-.023.631-.07.947a4.983 4.983 0 01-.958 2.29c-.841 1.11-1.94 1.8-3.33 1.986-1.145.152-2.209-.07-3.143-.77-.865-.655-1.356-1.52-1.484-2.595-.152-1.274.222-2.419.993-3.424.83-1.086 1.928-1.776 3.272-2.02 1.098-.2 2.15-.07 3.096.571.62.41 1.063.97 1.356 1.648.07.105.023.164-.117.2m3.868 6.461c-1.064-.024-2.034-.328-2.852-1.029a3.665 3.665 0 01-1.262-2.255c-.21-1.32.152-2.489.947-3.529.853-1.122 1.881-1.706 3.272-1.95 1.192-.21 2.314-.095 3.33.595.923.63 1.496 1.484 1.648 2.605.198 1.578-.257 2.863-1.344 3.962-.771.783-1.718 1.273-2.805 1.495-.315.06-.63.07-.934.106zm2.78-4.72c-.011-.153-.011-.27-.034-.387-.21-1.157-1.274-1.81-2.384-1.554-1.087.245-1.788.935-2.045 2.033-.21.912.234 1.835 1.075 2.21.643.28 1.285.244 1.905-.07.923-.48 1.425-1.228 1.484-2.233z","javascript":"M0 0h24v24H0V0zm22.034 18.276c-.175-1.095-.888-2.015-3.003-2.873-.736-.345-1.554-.585-1.797-1.14-.091-.33-.105-.51-.046-.705.15-.646.915-.84 1.515-.66.39.12.75.42.976.9 1.034-.676 1.034-.676 1.755-1.125-.27-.42-.404-.601-.586-.78-.63-.705-1.469-1.065-2.834-1.034l-.705.089c-.676.165-1.32.525-1.71 1.005-1.14 1.291-.811 3.541.569 4.471 1.365 1.02 3.361 1.244 3.616 2.205.24 1.17-.87 1.545-1.966 1.41-.811-.18-1.26-.586-1.755-1.336l-1.83 1.051c.21.48.45.689.81 1.109 1.74 1.756 6.09 1.666 6.871-1.004.029-.09.24-.705.074-1.65l.046.067zm-8.983-7.245h-2.248c0 1.938-.009 3.864-.009 5.805 0 1.232.063 2.363-.138 2.711-.33.689-1.18.601-1.566.48-.396-.196-.597-.466-.83-.855-.063-.105-.11-.196-.127-.196l-1.825 1.125c.305.63.75 1.172 1.324 1.517.855.51 2.004.675 3.207.405.783-.226 1.458-.691 1.811-1.411.51-.93.402-2.07.397-3.346.012-2.054 0-4.109 0-6.179l.004-.056z","typescript":"M1.125 0C.502 0 0 .502 0 1.125v21.75C0 23.498.502 24 1.125 24h21.75c.623 0 1.125-.502 1.125-1.125V1.125C24 .502 23.498 0 22.875 0zm17.363 9.75c.612 0 1.154.037 1.627.111a6.38 6.38 0 0 1 1.306.34v2.458a3.95 3.95 0 0 0-.643-.361 5.093 5.093 0 0 0-.717-.26 5.453 5.453 0 0 0-1.426-.2c-.3 0-.573.028-.819.086a2.1 2.1 0 0 0-.623.242c-.17.104-.3.229-.393.374a.888.888 0 0 0-.14.49c0 .196.053.373.156.529.104.156.252.304.443.444s.423.276.696.41c.273.135.582.274.926.416.47.197.892.407 1.266.628.374.222.695.473.963.753.268.279.472.598.614.957.142.359.214.776.214 1.253 0 .657-.125 1.21-.373 1.656a3.033 3.033 0 0 1-1.012 1.085 4.38 4.38 0 0 1-1.487.596c-.566.12-1.163.18-1.79.18a9.916 9.916 0 0 1-1.84-.164 5.544 5.544 0 0 1-1.512-.493v-2.63a5.033 5.033 0 0 0 3.237 1.2c.333 0 .624-.03.872-.09.249-.06.456-.144.623-.25.166-.108.29-.234.373-.38a1.023 1.023 0 0 0-.074-1.089 2.12 2.12 0 0 0-.537-.5 5.597 5.597 0 0 0-.807-.444 27.72 27.72 0 0 0-1.007-.436c-.918-.383-1.602-.852-2.053-1.405-.45-.553-.676-1.222-.676-2.005 0-.614.123-1.141.369-1.582.246-.441.58-.804 1.004-1.089a4.494 4.494 0 0 1 1.47-.629 7.536 7.536 0 0 1 1.77-.201zm-15.113.188h9.563v2.166H9.506v9.646H6.789v-9.646H3.375z","json":"M12.043 23.968c.479-.004.953-.029 1.426-.094a11.805 11.805 0 003.146-.863 12.404 12.404 0 003.793-2.542 11.977 11.977 0 002.44-3.427 11.794 11.794 0 001.02-3.476c.149-1.16.135-2.346-.045-3.499a11.96 11.96 0 00-.793-2.788 11.197 11.197 0 00-.854-1.617c-1.168-1.837-2.861-3.314-4.81-4.3a12.835 12.835 0 00-2.172-.87h-.005c.119.063.24.132.345.201.12.074.239.146.351.225a8.93 8.93 0 011.559 1.33c1.063 1.145 1.797 2.548 2.218 4.041.284.982.434 1.998.495 3.017.044.743.044 1.491-.047 2.229-.149 1.27-.554 2.51-1.228 3.596a7.475 7.475 0 01-1.903 2.084c-1.244.928-2.877 1.482-4.436 1.114a3.916 3.916 0 01-.748-.258 4.692 4.692 0 01-.779-.45 6.08 6.08 0 01-1.244-1.105 6.507 6.507 0 01-1.049-1.747 7.366 7.366 0 01-.494-2.54c-.03-1.273.225-2.553.854-3.67a6.43 6.43 0 011.663-1.918c.225-.178.464-.333.704-.479l.016-.007a5.121 5.121 0 00-1.441-.12 4.963 4.963 0 00-1.228.24c-.359.12-.704.27-1.019.45a6.146 6.146 0 00-.733.494c-.211.18-.42.36-.615.555-1.123 1.153-1.768 2.682-2.022 4.256-.15.973-.15 1.96-.091 2.95.105 1.395.391 2.787.945 4.062a8.518 8.518 0 001.348 2.173 8.14 8.14 0 003.132 2.23 7.934 7.934 0 002.113.54c.074.015.149.015.209.015zm-2.934-.398a4.102 4.102 0 01-.45-.228 8.5 8.5 0 01-2.038-1.534c-1.094-1.137-1.827-2.566-2.247-4.08a15.184 15.184 0 01-.495-3.172 12.14 12.14 0 01.046-2.082c.135-1.257.495-2.501 1.124-3.58a6.889 6.889 0 011.783-2.053 6.23 6.23 0 011.633-.9 5.363 5.363 0 013.522-.045c.029 0 .029 0 .045.03.015.015.045.015.06.03.045.016.104.045.165.074.239.12.479.271.704.42a6.294 6.294 0 012.097 2.502c.42.914.615 1.934.631 2.938.014 1.079-.18 2.157-.645 3.146a6.42 6.42 0 01-2.638 2.832c.09.03.18.045.271.075.225.044.449.074.688.074 1.468.045 2.892-.66 3.94-1.647.195-.18.375-.375.54-.585.225-.27.435-.54.614-.823.239-.375.435-.75.614-1.154a8.112 8.112 0 00.509-1.664c.196-1.004.211-2.022.149-3.026-.135-2.022-.673-4.045-1.842-5.724a9.054 9.054 0 00-.555-.719 9.868 9.868 0 00-1.063-1.034 8.477 8.477 0 00-1.363-.915 9.927 9.927 0 00-1.692-.598l-.3-.06c-.209-.03-.42-.044-.634-.06a8.453 8.453 0 00-1.015.016c-.704.045-1.412.16-2.112.337C5.799 1.227 2.863 3.566 1.3 6.67A11.834 11.834 0 00.238 9.801a11.81 11.81 0 00-.104 3.775c.12 1.02.374 2.023.778 2.977.227.57.511 1.124.825 1.648 1.094 1.783 2.683 3.236 4.51 4.24.688.39 1.408.69 2.157.944.226.074.45.15.689.21z","css":"M1.5 0h21l-1.91 21.563L11.977 24l-8.565-2.438L1.5 0zm17.09 4.413L5.41 4.41l.213 2.622 10.125.002-.255 2.716h-6.64l.24 2.573h6.182l-.366 3.523-2.91.804-2.956-.81-.188-2.11h-2.61l.29 3.855L12 19.288l5.373-1.53L18.59 4.414z","sql":"M21.678.521c-1.032-.92-2.28-.55-3.513.544a8.71 8.71 0 0 0-.547.535c-2.109 2.237-4.066 6.38-4.674 9.544.237.48.422 1.093.544 1.561a13.044 13.044 0 0 1 .164.703s-.019-.071-.096-.296l-.05-.146a1.689 1.689 0 0 0-.033-.08c-.138-.32-.518-.995-.686-1.289-.143.423-.27.818-.376 1.176.484.884.778 2.4.778 2.4s-.025-.099-.147-.442c-.107-.303-.644-1.244-.772-1.464-.217.804-.304 1.346-.226 1.478.152.256.296.698.422 1.186.286 1.1.485 2.44.485 2.44l.017.224a22.41 22.41 0 0 0 .056 2.748c.095 1.146.273 2.13.5 2.657l.155-.084c-.334-1.038-.47-2.399-.41-3.967.09-2.398.642-5.29 1.661-8.304 1.723-4.55 4.113-8.201 6.3-9.945-1.993 1.8-4.692 7.63-5.5 9.788-.904 2.416-1.545 4.684-1.931 6.857.666-2.037 2.821-2.912 2.821-2.912s1.057-1.304 2.292-3.166c-.74.169-1.955.458-2.362.629-.6.251-.762.337-.762.337s1.945-1.184 3.613-1.72C21.695 7.9 24.195 2.767 21.678.521m-18.573.543A1.842 1.842 0 0 0 1.27 2.9v16.608a1.84 1.84 0 0 0 1.835 1.834h9.418a22.953 22.953 0 0 1-.052-2.707c-.006-.062-.011-.141-.016-.2a27.01 27.01 0 0 0-.473-2.378c-.121-.47-.275-.898-.369-1.057-.116-.197-.098-.31-.097-.432 0-.12.015-.245.037-.386a9.98 9.98 0 0 1 .234-1.045l.217-.028c-.017-.035-.014-.065-.031-.097l-.041-.381a32.8 32.8 0 0 1 .382-1.194l.2-.019c-.008-.016-.01-.038-.018-.053l-.043-.316c.63-3.28 2.587-7.443 4.8-9.791.066-.069.133-.128.198-.194Z","bash":"M21.038,4.9l-7.577-4.498C13.009,0.134,12.505,0,12,0c-0.505,0-1.009,0.134-1.462,0.403L2.961,4.9 C2.057,5.437,1.5,6.429,1.5,7.503v8.995c0,1.073,0.557,2.066,1.462,2.603l7.577,4.497C10.991,23.866,11.495,24,12,24 c0.505,0,1.009-0.134,1.461-0.402l7.577-4.497c0.904-0.537,1.462-1.529,1.462-2.603V7.503C22.5,6.429,21.943,5.437,21.038,4.9z M15.17,18.946l0.013,0.646c0.001,0.078-0.05,0.167-0.111,0.198l-0.383,0.22c-0.061,0.031-0.111-0.007-0.112-0.085L14.57,19.29 c-0.328,0.136-0.66,0.169-0.872,0.084c-0.04-0.016-0.057-0.075-0.041-0.142l0.139-0.584c0.011-0.046,0.036-0.092,0.069-0.121 c0.012-0.011,0.024-0.02,0.036-0.026c0.022-0.011,0.043-0.014,0.062-0.006c0.229,0.077,0.521,0.041,0.802-0.101 c0.357-0.181,0.596-0.545,0.592-0.907c-0.003-0.328-0.181-0.465-0.613-0.468c-0.55,0.001-1.064-0.107-1.072-0.917 c-0.007-0.667,0.34-1.361,0.889-1.8l-0.007-0.652c-0.001-0.08,0.048-0.168,0.111-0.2l0.37-0.236 c0.061-0.031,0.111,0.007,0.112,0.087l0.006,0.653c0.273-0.109,0.511-0.138,0.726-0.088c0.047,0.012,0.067,0.076,0.048,0.151 l-0.144,0.578c-0.011,0.044-0.036,0.088-0.065,0.116c-0.012,0.012-0.025,0.021-0.038,0.028c-0.019,0.01-0.038,0.013-0.057,0.009 c-0.098-0.022-0.332-0.073-0.699,0.113c-0.385,0.195-0.52,0.53-0.517,0.778c0.003,0.297,0.155,0.387,0.681,0.396 c0.7,0.012,1.003,0.318,1.01,1.023C16.105,17.747,15.736,18.491,15.17,18.946z M19.143,17.859c0,0.06-0.008,0.116-0.058,0.145 l-1.916,1.164c-0.05,0.029-0.09,0.004-0.09-0.056v-0.494c0-0.06,0.037-0.093,0.087-0.122l1.887-1.129 c0.05-0.029,0.09-0.004,0.09,0.056V17.859z M20.459,6.797l-7.168,4.427c-0.894,0.523-1.553,1.109-1.553,2.187v8.833 c0,0.645,0.26,1.063,0.66,1.184c-0.131,0.023-0.264,0.039-0.398,0.039c-0.42,0-0.833-0.114-1.197-0.33L3.226,18.64 c-0.741-0.44-1.201-1.261-1.201-2.142V7.503c0-0.881,0.46-1.702,1.201-2.142l7.577-4.498c0.363-0.216,0.777-0.33,1.197-0.33 c0.419,0,0.833,0.114,1.197,0.33l7.577,4.498c0.624,0.371,1.046,1.013,1.164,1.732C21.686,6.557,21.12,6.411,20.459,6.797z","powershell":"M23.181 2.974c.568 0 .923.463.792 1.035l-3.659 15.982c-.13.572-.697 1.035-1.265 1.035H.819c-.568 0-.923-.463-.792-1.035L3.686 4.009c.13-.572.697-1.035 1.265-1.035zm-8.375 9.346c.251-.394.227-.905-.09-1.243L9.122 5.125c-.38-.404-1.037-.407-1.466-.003-.429.402-.468 1.056-.088 1.46l4.662 4.96v.11l-7.42 5.374c-.45.327-.533.977-.187 1.453.346.476.991.597 1.44.27l8.229-5.91c.28-.196.438-.365.514-.52zm-2.796 4.399a.928.928 0 00-.934.923c0 .51.418.923.934.923h4.433a.928.928 0 00.934-.923.928.928 0 00-.934-.923z","toml":"M.014 0h5.34v2.652H2.888v18.681h2.468V24H.015V0Zm17.622 5.049v2.78h-4.274v12.935h-3.008V7.83H6.059V5.05h11.577ZM23.986 24h-5.34v-2.652h2.467V2.667h-2.468V0h5.34v24Z","yaml":"m0 .97 4.111 6.453v4.09h2.638v-4.09L11.053.969H8.214L5.58 5.125 2.965.969Zm12.093.024-4.47 10.544h2.114l.97-2.345h4.775l.804 2.345h2.26L14.255.994Zm1.133 2.225 1.463 3.87h-3.096zm3.06 9.475v10.29H24v-2.199h-5.454v-8.091zm-12.175.002v10.335h2.217v-7.129l2.32 4.792h1.746l2.4-4.96v7.295h2.127V12.696h-2.904L9.44 17.37l-2.455-4.674Z","dockerfile":"M13.983 11.078h2.119a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.119a.185.185 0 00-.185.185v1.888c0 .102.083.185.185.185m-2.954-5.43h2.118a.186.186 0 00.186-.186V3.574a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m0 2.716h2.118a.187.187 0 00.186-.186V6.29a.186.186 0 00-.186-.185h-2.118a.185.185 0 00-.185.185v1.887c0 .102.082.185.185.186m-2.93 0h2.12a.186.186 0 00.184-.186V6.29a.185.185 0 00-.185-.185H8.1a.185.185 0 00-.185.185v1.887c0 .102.083.185.185.186m-2.964 0h2.119a.186.186 0 00.185-.186V6.29a.185.185 0 00-.185-.185H5.136a.186.186 0 00-.186.185v1.887c0 .102.084.185.186.186m5.893 2.715h2.118a.186.186 0 00.186-.185V9.006a.186.186 0 00-.186-.186h-2.118a.185.185 0 00-.185.185v1.888c0 .102.082.185.185.185m-2.93 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.083.185.185.185m-2.964 0h2.119a.185.185 0 00.185-.185V9.006a.185.185 0 00-.184-.186h-2.12a.186.186 0 00-.186.186v1.887c0 .102.084.185.186.185m-2.92 0h2.12a.185.185 0 00.184-.185V9.006a.185.185 0 00-.184-.186h-2.12a.185.185 0 00-.184.185v1.888c0 .102.082.185.185.185M23.763 9.89c-.065-.051-.672-.51-1.954-.51-.338.001-.676.03-1.01.087-.248-1.7-1.653-2.53-1.716-2.566l-.344-.199-.226.327c-.284.438-.49.922-.612 1.43-.23.97-.09 1.882.403 2.661-.595.332-1.55.413-1.744.42H.751a.751.751 0 00-.75.748 11.376 11.376 0 00.692 4.062c.545 1.428 1.355 2.48 2.41 3.124 1.18.723 3.1 1.137 5.275 1.137.983.003 1.963-.086 2.93-.266a12.248 12.248 0 003.823-1.389c.98-.567 1.86-1.288 2.61-2.136 1.252-1.418 1.998-2.997 2.553-4.4h.221c1.372 0 2.215-.549 2.68-1.009.309-.293.55-.65.707-1.046l.098-.288Z","php":"M7.01 10.207h-.944l-.515 2.648h.838c.556 0 .97-.105 1.242-.314.272-.21.455-.559.55-1.049.092-.47.05-.802-.124-.995-.175-.193-.523-.29-1.047-.29zM12 5.688C5.373 5.688 0 8.514 0 12s5.373 6.313 12 6.313S24 15.486 24 12c0-3.486-5.373-6.312-12-6.312zm-3.26 7.451c-.261.25-.575.438-.917.551-.336.108-.765.164-1.285.164H5.357l-.327 1.681H3.652l1.23-6.326h2.65c.797 0 1.378.209 1.744.628.366.418.476 1.002.33 1.752a2.836 2.836 0 0 1-.305.847c-.143.255-.33.49-.561.703zm4.024.715l.543-2.799c.063-.318.039-.536-.068-.651-.107-.116-.336-.174-.687-.174H11.46l-.704 3.625H9.388l1.23-6.327h1.367l-.327 1.682h1.218c.767 0 1.295.134 1.586.401s.378.7.263 1.299l-.572 2.944h-1.389zm7.597-2.265a2.782 2.782 0 0 1-.305.847c-.143.255-.33.49-.561.703a2.44 2.44 0 0 1-.917.551c-.336.108-.765.164-1.286.164h-1.18l-.327 1.682h-1.378l1.23-6.326h2.649c.797 0 1.378.209 1.744.628.366.417.477 1.001.331 1.751zM17.766 10.207h-.943l-.516 2.648h.838c.557 0 .971-.105 1.242-.314.272-.21.455-.559.551-1.049.092-.47.049-.802-.125-.995s-.524-.29-1.047-.29z","ruby":"M20.156.083c3.033.525 3.893 2.598 3.829 4.77L24 4.822 22.635 22.71 4.89 23.926h.016C3.433 23.864.15 23.729 0 19.139l1.645-3 2.819 6.586.503 1.172 2.805-9.144-.03.007.016-.03 9.255 2.956-1.396-5.431-.99-3.9 8.82-.569-.615-.51L16.5 2.114 20.159.073l-.003.01zM0 19.089zM5.13 5.073c3.561-3.533 8.157-5.621 9.922-3.84 1.762 1.777-.105 6.105-3.673 9.636-3.563 3.532-8.103 5.734-9.864 3.957-1.766-1.777.045-6.217 3.612-9.75l.003-.003z","swift":"M7.508 0c-.287 0-.573 0-.86.002-.241.002-.483.003-.724.01-.132.003-.263.009-.395.015A9.154 9.154 0 0 0 4.348.15 5.492 5.492 0 0 0 2.85.645 5.04 5.04 0 0 0 .645 2.848c-.245.48-.4.972-.495 1.5-.093.52-.122 1.05-.136 1.576a35.2 35.2 0 0 0-.012.724C0 6.935 0 7.221 0 7.508v8.984c0 .287 0 .575.002.862.002.24.005.481.012.722.014.526.043 1.057.136 1.576.095.528.25 1.02.495 1.5a5.03 5.03 0 0 0 2.205 2.203c.48.244.97.4 1.498.495.52.093 1.05.124 1.576.138.241.007.483.009.724.01.287.002.573.002.86.002h8.984c.287 0 .573 0 .86-.002.241-.001.483-.003.724-.01a10.523 10.523 0 0 0 1.578-.138 5.322 5.322 0 0 0 1.498-.495 5.035 5.035 0 0 0 2.203-2.203c.245-.48.4-.972.495-1.5.093-.52.124-1.05.138-1.576.007-.241.009-.481.01-.722.002-.287.002-.575.002-.862V7.508c0-.287 0-.573-.002-.86a33.662 33.662 0 0 0-.01-.724 10.5 10.5 0 0 0-.138-1.576 5.328 5.328 0 0 0-.495-1.5A5.039 5.039 0 0 0 21.152.645 5.32 5.32 0 0 0 19.654.15a10.493 10.493 0 0 0-1.578-.138 34.98 34.98 0 0 0-.722-.01C17.067 0 16.779 0 16.492 0H7.508zm6.035 3.41c4.114 2.47 6.545 7.162 5.549 11.131-.024.093-.05.181-.076.272l.002.001c2.062 2.538 1.5 5.258 1.236 4.745-1.072-2.086-3.066-1.568-4.088-1.043a6.803 6.803 0 0 1-.281.158l-.02.012-.002.002c-2.115 1.123-4.957 1.205-7.812-.022a12.568 12.568 0 0 1-5.64-4.838c.649.48 1.35.902 2.097 1.252 3.019 1.414 6.051 1.311 8.197-.002C9.651 12.73 7.101 9.67 5.146 7.191a10.628 10.628 0 0 1-1.005-1.384c2.34 2.142 6.038 4.83 7.365 5.576C8.69 8.408 6.208 4.743 6.324 4.86c4.436 4.47 8.528 6.996 8.528 6.996.154.085.27.154.36.213.085-.215.16-.437.224-.668.708-2.588-.09-5.548-1.893-7.992z","kotlin":"M24 24H0V0h24L12 12Z","lua":"M.38 10.377l-.272-.037c-.048.344-.082.695-.101 1.041l.275.016c.018-.34.051-.682.098-1.02zM4.136 3.289l-.184-.205c-.258.232-.509.48-.746.734l.202.188c.231-.248.476-.49.728-.717zM5.769 2.059l-.146-.235c-.296.186-.586.385-.863.594l.166.219c.27-.203.554-.399.843-.578zM1.824 18.369c.185.297.384.586.593.863l.22-.164c-.205-.271-.399-.555-.58-.844l-.233.145zM1.127 16.402l-.255.104c.129.318.274.635.431.943l.005.01.245-.125-.005-.01c-.153-.301-.295-.611-.421-.922zM.298 9.309l.269.063c.076-.332.168-.664.272-.986l-.261-.087c-.108.332-.202.672-.28 1.01zM.274 12.42l-.275.01c.012.348.04.699.083 1.043l.273-.033c-.042-.336-.069-.68-.081-1.02zM.256 14.506c.073.34.162.682.264 1.014l.263-.08c-.1-.326-.187-.658-.258-.99l-.269.056zM11.573.275L11.563 0c-.348.012-.699.039-1.044.082l.034.273c.338-.041.68-.068 1.02-.08zM23.221 8.566c.1.326.186.66.256.992l.27-.059c-.072-.34-.16-.682-.262-1.014l-.264.081zM17.621 1.389c-.309-.164-.627-.314-.947-.449l-.107.252c.314.133.625.281.926.439l.128-.242zM15.693.572c-.332-.105-.67-.199-1.01-.277l-.063.268c.332.076.664.168.988.273l.085-.264zM6.674 1.545c.298-.15.606-.291.916-.418L7.486.873c-.317.127-.632.272-.937.428l-.015.008.125.244.015-.008zM23.727 11.588l.275-.01a11.797 11.797 0 0 0-.082-1.045l-.273.033c.041.338.068.682.08 1.022zM13.654.105c-.346-.047-.696-.08-1.043-.098l-.014.273c.339.018.683.051 1.019.098l.038-.273zM9.544.527l-.058-.27c-.34.072-.681.16-1.014.264l.081.262c.325-.099.659-.185.991-.256zM1.921 5.469l.231.15c.185-.285.384-.566.592-.834l-.217-.17c-.213.276-.417.563-.606.854zM.943 7.318l.253.107c.132-.313.28-.625.439-.924l-.243-.128c-.163.307-.314.625-.449.945zM18.223 21.943l.145.234c.295-.186.586-.385.863-.594l-.164-.219c-.272.204-.557.4-.844.579zM21.248 19.219l.217.17c.215-.273.418-.561.607-.854l-.23-.148c-.186.285-.385.564-.594.832zM19.855 20.715l.184.203c.258-.23.51-.479.746-.732l-.201-.188c-.23.248-.477.488-.729.717zM22.359 17.504l.244.129c.162-.307.314-.625.449-.945l-.254-.107a11.27 11.27 0 0 1-.439.923zM23.617 13.629l.273.039c.049-.346.082-.695.102-1.043l-.275-.014c-.018.338-.051.682-.1 1.018zM23.156 15.621l.264.086c.107-.332.201-.67.279-1.01l-.268-.063c-.077.333-.169.665-.275.987zM22.453 6.672c.154.303.297.617.424.932l.256-.104c-.131-.322-.277-.643-.436-.953l-.244.125zM8.296 23.418c.331.107.67.201 1.009.279l.062-.268c-.331-.076-.663-.168-.986-.273l-.085.262zM10.335 23.889c.345.049.696.082 1.043.102l.014-.275c-.339-.018-.682-.051-1.019-.098l-.038.271zM17.326 22.449c-.303.154-.613.297-.926.424l.104.256c.318-.131.639-.275.947-.434l.004-.002-.123-.246-.006.002zM4.613 21.467c.274.213.562.418.854.605l.149-.23c-.285-.184-.565-.385-.833-.592l-.17.217zM12.417 23.725l.009.275c.348-.014.699-.041 1.045-.084l-.035-.271c-.336.041-.68.068-1.019.08zM6.37 22.604c.307.162.625.314.946.449l.107-.254c-.313-.133-.624-.279-.924-.439l-.129.244zM3.083 20.041c.233.258.48.51.734.746l.188-.201c-.249-.23-.49-.477-.717-.729l-.205.184zM14.445 23.475l.059.27c.34-.074.68-.162 1.014-.266l-.082-.262c-.325.099-.659.185-.991.258zM21.18.129A2.689 2.689 0 1 0 21.18 5.507 2.689 2.689 0 1 0 21.18.129zM15.324 15.447c0 .471.314.66.852.66.67 0 1.297-.396 1.297-1.016v-.645c-.23.107-.379.141-1.107.24-.735.109-1.042.306-1.042.761zM12 2.818c-5.07 0-9.18 4.109-9.18 9.18 0 5.068 4.11 9.18 9.18 9.18 5.07 0 9.18-4.111 9.18-9.18 0-5.07-4.11-9.18-9.18-9.18zm-2.487 13.77H5.771v-6.023h.769v5.346h2.974v.677zm4.13 0h-.619v-.67c-.405.57-.811.793-1.446.793-.843 0-1.38-.463-1.38-1.182v-3.271h.686v3c0 .52.347.85.893.85.719 0 1.181-.578 1.181-1.461v-2.389h.686v4.33zm-.53-8.393c0-1.484 1.205-2.689 2.689-2.689s2.688 1.205 2.688 2.689-1.203 2.688-2.688 2.688-2.689-1.203-2.689-2.688zm5.567 7.856v.52c-.223.059-.33.074-.471.074-.34 0-.637-.238-.711-.57-.381.406-.918.637-1.471.637-.877 0-1.422-.463-1.422-1.248 0-.527.256-.916.76-1.123.266-.107.414-.141 1.389-.264.545-.066.719-.191.719-.48v-.182c0-.412-.348-.645-.967-.645-.645 0-.957.24-1.016.77h-.693c.041-1 .686-1.404 1.734-1.404 1.066 0 1.627.412 1.627 1.182v2.412c0 .215.133.338.373.338.041-.002.074-.002.149-.017z","html":"M1.5 0h21l-1.91 21.563L11.977 24l-8.564-2.438L1.5 0zm7.031 9.75l-.232-2.718 10.059.003.23-2.622L5.412 4.41l.698 8.01h9.126l-.326 3.426-2.91.804-2.955-.81-.188-2.11H6.248l.33 4.171L12 19.351l5.379-1.443.744-8.157H8.531z","xml":"M4.345 7.053c-.495.02-.44.725-.536 1.081-.157.583-.3 1.325-.347 1.926-.046.585-.008 1.127.066 1.719.058.46.191.767.07.89-.108.11-3.216 2.962-3.466 3.123-.26.169-.08.584.069.817.157.246.23.373.557.33.306-.042.405-.409.583-.606.228-.252 2.421-2.401 2.616-2.401.077.544.367 1.064.67 1.513.15.222.314.439.505.629.175.175.4.317.587.45.44.024.795-.301.35-.67-.17-.14-.735-.971-.927-1.43-.18-.43-.574-1.076-.146-1.428 1.494-1.23 3.72-2.262 4.247-2.313-.257 1.024-1.356 3.048-1.757 4.012-.14.333-.231.732-.185 1.094.055.434.383.774.587.806.417-.023.7-.387.946-.645.343-.357.634-.685.974-1.043.339-.356.672-.731.971-1.07.184-.207.674-.713.963-.713-.11.693-.716 1.552-.839 2.254-.125.716.531 1.596 1.217.956.623-.58 1.255-1.129 1.867-1.72.217-.208.175.037.224.242.05.208.176.91.275 1.1.18.346.496.592.897.598.362.006.727-.161.982-.414.19-.187.513-.699.154-.832-.23-.086-.217-.176-.495-.129-.172.029-.362.074-.507.179-.367-.003-.381-.89-.324-1.161.068-.327.207-.659.185-.998-.026-.418-.478-.69-.582-.72-.156-.076-.253.023-.458.212-.173.161-.363.332-.535.495-.34.322-.768.813-.942.813.305-.705.708-2.652-.643-2.48-.563.071-.95.377-1.394.71-.29.28-.683.641-.936.87-.236.216-.371.404-.496.404.132-.747 1.685-3.167.885-3.853-.158-.136-.313-.325-.515-.349a4.637 4.637 0 0 0-.833.19c-.565.18-2.78 1.28-4.19 2.289-.131.094-.214-.085-.231-.29-.087-1.058.199-2.19.496-3.188.208-.696-.557-1.225-.659-1.249zm18.177.874c-.166.364-.2.894-.248 1.319a24.307 24.307 0 0 0-1.246-.115c.238.296.691.588 1.056.724-.048.366-.434.67-.599 1.021.458-.127.676-.47.989-.821.362.22.791.627 1.26.636-.177-.376-.334-.695-.658-.966.269-.175.717-.362.924-.633-.345-.074-.718-.093-1.052-.015-.258-.284-.3-.772-.426-1.15zm-2.92.079c-.23.02-.613.49-.832.773-.807 1.039-1.542 3.15-1.661 3.542-.363 1.195-.502 2.672.28 3.722.456.612 1.258.66 2.041.434.405-.116.812-.406.95-.723.114-.263.174-.753-.404-.38-.224.145-.634.304-1.37.291-.247-.004-.651-.357-.76-.722-.192-.595-.11-1.393-.11-1.393.167-1.028.642-2.146 1.061-3.076.163-.36.658-1.259.842-1.546 0 0 .239-.373.131-.77-.031-.116-.091-.16-.168-.152zm3.072 2.976c-.12.264-.144.648-.18.956-.274-.031-.63-.066-.904-.083.172.215.501.426.766.525-.034.265-.314.486-.434.741.332-.092.49-.34.717-.596.263.16.575.456.914.462-.127-.273-.242-.504-.477-.701.195-.127.52-.262.67-.46a1.77 1.77 0 0 0-.763-.01c-.187-.206-.217-.56-.309-.834zm-1.123 2.422c-.083.183-.1.449-.125.662a12.6 12.6 0 0 0-.624-.058c.119.148.346.295.53.363-.025.184-.219.336-.301.513.23-.064.339-.236.496-.413.181.11.397.316.632.32-.088-.19-.168-.349-.33-.485.135-.087.36-.181.463-.317a1.22 1.22 0 0 0-.527-.008c-.13-.142-.151-.387-.214-.576z","markdown":"M22.27 19.385H1.73A1.73 1.73 0 010 17.655V6.345a1.73 1.73 0 011.73-1.73h20.54A1.73 1.73 0 0124 6.345v11.308a1.73 1.73 0 01-1.73 1.731zM5.769 15.923v-4.5l2.308 2.885 2.307-2.885v4.5h2.308V8.078h-2.308l-2.307 2.885-2.308-2.885H3.46v7.847zM21.232 12h-2.309V8.077h-2.307V12h-2.308l3.461 4.039z"};
  const FILE_LOGO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/></svg>';
  const TERMINAL_LOGO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M4 5h16v14H4zM7 9l3 3-3 3M12 15h5"/></svg>';
  const SLIDERS_LOGO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0M14 5v4M8 10v4M16 15v4"/></svg>';
  const EXTRA_LOGOS = { batch: TERMINAL_LOGO, ini: SLIDERS_LOGO, text: FILE_LOGO };

  function logoFor(id) {
    if (LOGOS[id]) return '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="' + LOGOS[id] + '"/></svg>';
    return EXTRA_LOGOS[id] || FILE_LOGO;
  }

  const ALIAS = {};
  for (const id of Object.keys(INFO)) {
    const info = INFO[id];
    info[3].split(' ').forEach(a => { ALIAS[a] = id; });
    ALIAS[info[0].toLowerCase()] = id;
  }

  function resolveLang(input) {
    if (!input) return 'text';
    let k = String(input).trim().toLowerCase().replace(/^\./, '');
    if (ALIAS[k]) return ALIAS[k];
    const baseName = k.split(/[\\/]/).pop();
    if (ALIAS[baseName]) return ALIAS[baseName];
    const dot = baseName.lastIndexOf('.');
    if (dot > 0) {
      const ext = baseName.slice(dot + 1);
      if (ALIAS[ext]) return ALIAS[ext];
    }
    return 'text';
  }

  function infoFor(input) {
    const id = resolveLang(input);
    return { id, name: INFO[id][0], short: INFO[id][1], color: INFO[id][2], logo: logoFor(id) };
  }
  function logo(input) { return logoFor(resolveLang(input)); }

  // ------------------------------------------------------------ markup & markdown

  function highlightMarkup(code) {
    let out = '', i = 0;
    const n = code.length;
    while (i < n) {
      if (code.startsWith('<!--', i)) {
        const end = code.indexOf('-->', i + 4);
        const stop = end < 0 ? n : end + 3;
        out += span('com', code.slice(i, stop)); i = stop; continue;
      }
      if (code.startsWith('<![CDATA[', i)) {
        const end = code.indexOf(']]>', i + 9);
        const stop = end < 0 ? n : end + 3;
        out += span('meta', code.slice(i, stop)); i = stop; continue;
      }
      if (code[i] === '<') {
        if (/^<!DOCTYPE/i.test(code.slice(i, i + 9))) {
          const end = code.indexOf('>', i);
          const stop = end < 0 ? n : end + 1;
          out += span('meta', code.slice(i, stop)); i = stop; continue;
        }
        const m = code.slice(i).match(/^<\/?([A-Za-z][\w:.-]*)/);
        if (m) {
          const openLen = m[0].length - m[1].length;
          out += span('punc', m[0].slice(0, openLen)) + span('tag', m[1]);
          i += m[0].length;
          while (i < n && code[i] !== '>') {
            if (/\s/.test(code[i])) { out += ' '; i++; continue; }
            if (code[i] === '/' && code[i + 1] === '>') break;
            if (code[i] === '"' || code[i] === "'") {
              const q = code[i]; let j = i + 1;
              while (j < n && code[j] !== q) j++;
              j = Math.min(n, j + 1);
              out += span('str', code.slice(i, j)); i = j; continue;
            }
            if (code[i] === '=') { out += span('punc', '='); i++; continue; }
            const am = code.slice(i).match(/^[^\s=>"'/]+/);
            if (am) { out += span('attr', am[0]); i += am[0].length; continue; }
            out += esc(code[i]); i++;
          }
          if (code[i] === '>') { out += span('punc', '>'); i++; }
          continue;
        }
      }
      if (code[i] === '&') {
        const em = code.slice(i).match(/^&[a-zA-Z#0-9]+;/);
        if (em) { out += span('lit', em[0]); i += em[0].length; continue; }
      }
      let j = i + 1;
      while (j < n && code[j] !== '<' && code[j] !== '&') j++;
      out += esc(code.slice(i, j)); i = j;
    }
    return out;
  }

  function inlineMarkdown(s) {
    return s.split(/(`[^`]*`|\*\*[^*]+\*\*|~~[^~]+~~|\[[^\]]*\]\([^)]*\))/g).map(part => {
      if (/^`/.test(part)) return span('str', part);
      if (/^\*\*/.test(part)) return span('attr', part);
      if (/^~~/.test(part)) return span('com', part);
      if (/^\[/.test(part)) return span('fn', part);
      return esc(part);
    }).join('');
  }

  function highlightMarkdown(code) {
    return code.split('\n').map(line => {
      const m = line.match(/^(#{1,6})(\s+)(.*)$/);
      if (m) return span('kw', m[1]) + m[2] + inlineMarkdown(m[3]);
      const li = line.match(/^(\s*)([-*+]|\d+\.)(\s+)(.*)$/);
      if (li) return li[1] + span('lit', li[2]) + li[3] + inlineMarkdown(li[4]);
      if (/^\s*```/.test(line)) return span('meta', line);
      if (/^\s*>/.test(line)) return span('meta', line.slice(0, line.indexOf('>') + 1)) + inlineMarkdown(line.slice(line.indexOf('>') + 1));
      return inlineMarkdown(line);
    }).join('\n');
  }

  // ------------------------------------------------------------ generic tokenizer

  const NUM_RE = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?[fFlLuU]*)/;
  const IDENT_RE = /^[A-Za-z_$\u00C0-\uFFFF][\w$\u00C0-\uFFFF]*/;
  const IDENT_DASH_RE = /^[A-Za-z_$\u00C0-\uFFFF][\w$\u00C0-\uFFFF-]*/;

  function tokenizeLine(line, spec, state) {
    let out = '', i = 0;
    const n = line.length;
    if (spec.preproc && !state.open && /^\s*#\s*(include|define|ifdef|ifndef|endif|else|elif|pragma|undef|error|warning|region|endregion|line)\b/.test(line)) {
      return span('meta', line);
    }
    while (i < n) {
      if (state.open) {
        const closed = line.indexOf(state.open.close, i);
        if (closed < 0) { out += span(state.open.cls, line.slice(i)); i = n; break; }
        const end = closed + state.open.close.length;
        out += span(state.open.cls, line.slice(i, end));
        i = end; state.open = null; continue;
      }
      const ch = line[i];

      if (spec.block) {
        let hit = false;
        for (const [open, close, cls] of spec.block) {
          if (line.startsWith(open, i)) {
            const after = i + open.length;
            const closed = line.indexOf(close, after);
            if (closed < 0) {
              // A single-line pair (for example "//") inside quotes never reaches here.
              out += span(cls, line.slice(i));
              state.open = { close, cls }; i = n;
            } else {
              const end = closed + close.length;
              out += span(cls, line.slice(i, end)); i = end;
            }
            hit = true; break;
          }
        }
        if (hit) continue;
      }

      if (spec.line) {
        let hit = false;
        for (const [prefix, needsSpace] of spec.line) {
          if (needsSpace && prefix === '#' ) {
            if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
              out += span('com', line.slice(i)); i = n; hit = true; break;
            }
            continue;
          }
          if (line.startsWith(prefix, i)) {
            out += span('com', line.slice(i)); i = n; hit = true; break;
          }
        }
        if (hit) continue;
      }

      if (spec.dashWord && ch === '-' && i + 1 < n && /[A-Za-z]/.test(line[i + 1]) && (i === 0 || /[\s(,;]/.test(line[i - 1]))) {
        const m = line.slice(i + 1).match(/^[A-Za-z][\w-]*/);
        const w = '-' + m[0]; out += span('attr', w); i += w.length; continue;
      }

      if (spec.str && spec.str.indexOf(ch) !== -1) {
        let j = i + 1, closed = false;
        const allowEsc = !spec.noEscape;
        while (j < n) {
          const c = line[j];
          if (allowEsc && c === '\\') { j += 2; continue; }
          if (c === ch) { closed = true; j++; break; }
          j++;
        }
        if (!closed && spec.multilineStr && spec.multilineStr.indexOf(ch) !== -1) {
          out += span('str', line.slice(i)); i = n;
          state.open = { close: ch, cls: 'str' };
          continue;
        }
        const stop = Math.min(j, n);
        const scls = spec.keyStrings && /^\s*:/.test(line.slice(stop)) ? 'prop' : 'str';
        out += span(scls, line.slice(i, stop));
        i = stop; continue;
      }

      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(line[i + 1] || '') && !spec.identDash)) {
        const m = line.slice(i).match(spec.numRe || NUM_RE);
        if (m) { out += span('num', m[0]); i += m[0].length; continue; }
      }

      if (ch === '#' && /^#[0-9a-fA-F]{3,8}\b/.test(line.slice(i)) && (spec.identDash || spec.ci && spec.dashWord)) {
        const m = line.slice(i).match(/^#[0-9a-fA-F]{3,8}\b/);
        out += span('num', m[0]); i += m[0].length; continue;
      }

      if (/[A-Za-z_$\u00C0-\uFFFF]/.test(ch) || (spec.identDash && ch === '-' && /[A-Za-z-]/.test(line[i + 1] || ''))) {
        const m = line.slice(i).match(spec.identDash ? IDENT_DASH_RE : IDENT_RE);
        if (m) {
          const w = m[0];
          const lower = spec.ci ? w.toLowerCase() : w;
          const rest = line.slice(i + w.length);
          let cls = '';
          if (spec.kwSet.has(lower)) cls = 'kw';
          else if (spec.litSet.has(lower)) cls = 'lit';
          else if (spec.biSet.has(lower)) cls = 'bi';
          else if (spec.ci && spec.dashWord && /^\$/.test(w)) cls = 'bi';
          else if (spec.identDash && /^\s*:[^:]/.test(rest)) cls = 'prop';
          else if (spec.propColon && /^\s*(?::(?!=)|=(?!=))/.test(rest)) cls = 'prop';
          else if (/^\s*\(/.test(rest) || (spec.macros && rest.startsWith('!'))) cls = 'fn';
          else if (i > 0 && line[i - 1] === '.' && !spec.identDash) cls = 'prop';
          else if (spec.typeCase && /^[A-Z][a-z0-9]/.test(w) && !/^[A-Z0-9_]+$/.test(w)) cls = 'type';
          out += cls ? span(cls, w) : esc(w);
          i += w.length; continue;
        }
      }

      out += esc(ch); i++;
    }
    return out;
  }

  function highlightGeneric(code, spec) {
    const state = { open: null };
    return code.split('\n').map(line => tokenizeLine(line, spec, state)).join('\n');
  }

  /**
   * Highlight a whole block of code. Newlines are kept as real newlines.
   * `lang` may be a language name, alias or a file name.
   */
  function code(text, lang) {
    const id = resolveLang(lang);
    text = String(text == null ? '' : text);
    if (id === 'text') return esc(text);
    if (id === 'html' || id === 'xml') return highlightMarkup(text);
    if (id === 'markdown') return highlightMarkdown(text);
    if (id === 'batch') return esc(text);
    readSpec(id);
    return highlightGeneric(text, SPECS[id]);
  }

  /** Highlight a single line (used inside diff rows). */
  function line(text, lang) {
    const id = resolveLang(lang);
    text = String(text == null ? '' : text);
    if (id === 'text') return esc(text);
    if (id === 'html' || id === 'xml') return highlightMarkup(text);
    if (id === 'markdown') return highlightMarkdown(text);
    if (id === 'batch') return esc(text);
    return tokenizeLine(text, SPECS[id], { open: null });
  }

  // Lazily turn word lists into sets once per language.
  const SPEC_SETS = {};
  function readSpec(id) {
    let s = SPEC_SETS[id];
    if (s) return s;
    const raw = SPECS[id];
    if (!raw) return null;
    s = raw;
    if (!(raw.kwSet instanceof Set)) {
      s = Object.assign({}, raw, {
        kwSet: makeSet(raw.kwSet, raw.ci), litSet: makeSet(raw.litSet, raw.ci),
        biSet: makeSet(raw.biSet, raw.ci), macros: !!raw.macros,
      });
    }
    SPEC_SETS[id] = s; SPECS[id] = s;
    return s;
  }
  function makeSet(v, ci) {
    if (v instanceof Set) return v;
    const out = new Set();
    (v || '').trim().split(/\s+/).filter(Boolean).forEach(w => out.add(ci ? w.toLowerCase() : w));
    return out;
  }
  // SPECS was built with base(): those sets are already Sets, so readSpec just returns them.

  window.Highlight = { code, line, infoFor, logo, resolveLang, esc };
})();
