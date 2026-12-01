import { useSyncExternalStore } from 'react';
import { loadSettings, type Settings } from './settings';

type Language = Settings['language'];
let language: Language = loadSettings().language;
const listeners = new Set<() => void>();
const messages = new Map<string, [string, string]>();
const rows = `
第 {page} 页|Page {page}|第 {page} 頁
第 {page} / {total} 页|Page {page} / {total}|第 {page} / {total} 頁
找到 {count} 处匹配 · {pages} 页|{count} matches · {pages} pages|找到 {count} 處相符 · {pages} 頁
本次用量 {count} tokens|Usage: {count} tokens|本次用量 {count} tokens
本次约 {count} tokens（估算）|Estimated usage: {count} tokens|本次約 {count} tokens（估算）
每次提问约附带 {count} tokens 的文档内容|About {count} document tokens per question|每次提問約附帶 {count} tokens 的文件內容
无法打开文档：|Cannot open document: |無法開啟文件：
无法打开文件选择器：|Cannot open file picker: |無法開啟檔案選擇器：
系统集成初始化失败：|System integration failed: |系統整合初始化失敗：
只能打开 PDF 文件|Only PDF files can be opened|只能開啟 PDF 檔案
无法打开文件，请检查文件是否存在以及访问权限|Cannot open the file. Check its location and permissions.|無法開啟檔案，請檢查位置與存取權限
当前版本支持最大 512 MB 的 PDF 文件|PDF files up to 512 MB are supported|目前支援最大 512 MB 的 PDF 檔案
该文件不是有效的 PDF 文档|The file is not a valid PDF|該檔案不是有效的 PDF 文件
AI 翻译未返回有效的 JSON，请重试|AI returned invalid translation JSON. Please retry.|AI 翻譯未傳回有效的 JSON，請重試
AI 翻译段落数量不匹配，请重试|AI translation block count does not match. Please retry.|AI 翻譯段落數量不符，請重試
无法连接 AI 网关，请检查地址、网络或网关的跨域（CORS）设置|Cannot connect to the AI gateway. Check the URL, network and CORS settings.|無法連線 AI 閘道，請檢查網址、網路或 CORS 設定
AI 网关返回|AI gateway returned|AI 閘道傳回
AI 网关没有返回内容|AI gateway returned no content|AI 閘道未傳回內容
机器翻译服务暂时无法访问，请检查网络，或改用 AI 翻译|Machine translation is unavailable. Check your connection or use AI translation.|機器翻譯服務暫時無法存取，請檢查網路或改用 AI 翻譯
DeepPage · PDF 阅读器|DeepPage · PDF Reader|DeepPage · PDF 閱讀器
DeepPage — 阅读指南.pdf|DeepPage — Reading guide.pdf|DeepPage — 閱讀指南.pdf
未命名.pdf|Untitled.pdf|未命名.pdf
最多同时打开 8 份文档，请先关闭一个标签页。|Up to 8 documents can be open. Close a tab first.|最多同時開啟 8 份文件，請先關閉一個分頁。
请选择 PDF 格式的文件。|Please choose a PDF file.|請選擇 PDF 格式的檔案。
当前版本支持最大 512 MB 的 PDF 文件。|PDF files up to 512 MB are supported.|目前支援最大 512 MB 的 PDF 檔案。
无法加载内置阅读指南|Cannot load the reading guide|無法載入內建閱讀指南
文件已损坏或不是有效的 PDF|The file is damaged or is not a valid PDF|檔案已損壞或不是有效的 PDF
浏览器预览需要重新选择文件。Windows 安装版可直接打开最近文档。|Choose the file again in the browser. The desktop app can reopen recent files.|瀏覽器預覽需要重新選擇檔案。桌面版可直接開啟最近文件。
选择 PDF 文件|Choose PDF files|選擇 PDF 檔案
首页|Home|首頁
设置|Settings|設定
已打开文档|Open documents|已開啟文件
关闭文档 (Ctrl W)|Close document (Ctrl W)|關閉文件 (Ctrl W)
打开 PDF|Open PDF|開啟 PDF
打开 PDF (Ctrl O)|Open PDF (Ctrl O)|開啟 PDF (Ctrl O)
我的工作空间|Workspace|我的工作空間
阅读首页|Home|閱讀首頁
最近阅读|Recent documents|最近閱讀
打开本地文件|Open local file|開啟本機檔案
开始探索|Explore|開始探索
阅读指南|Reading guide|閱讀指南
快捷键|Keyboard shortcuts|快捷鍵
你的文档，只在本机|Your documents stay local|你的文件，只在本機
无需登录 · 离线阅读|No sign-in · Offline reading|無需登入 · 離線閱讀
轻阅读，深思考|Read and think|輕閱讀，深思考
每一份文档，|Every document|每一份文件，
都值得认真阅读。|deserves your attention.|都值得認真閱讀。
打开你的 PDF，在清晰、安静的空间里，|Open your PDF in a quiet space.|開啟你的 PDF，在清晰、安靜的空間裡，
找回阅读的节奏。|Find your reading rhythm.|找回閱讀的節奏。
打开 PDF 文件|Open PDF file|開啟 PDF 檔案
也可以将 PDF 文件拖到这里|Or drop PDF files here|也可以將 PDF 檔案拖到這裡
为专注而设计|Designed for focus|為專注而設計
查找最近文档|Search recent documents|尋找最近文件
查找文档|Find documents|尋找文件
清空阅读记录|Clear reading history|清空閱讀記錄
清空阅读记录（不会删除文件）|Clear history (files are not deleted)|清空閱讀記錄（不會刪除檔案）
文档名称|Document name|文件名稱
阅读进度|Progress|閱讀進度
上次打开|Last opened|上次開啟
页|pages|頁
 · 内置指南| · Built-in guide| · 內建指南
第|Page|第
移除记录|Remove from history|移除記錄
没有匹配的文档|No matching documents|沒有相符的文件
你的下一段阅读，从这里开始|Start reading here|你的下一段閱讀，從這裡開始
打开第一份 PDF，它会出现在这里。|Open a PDF to see it here.|開啟第一份 PDF，它會出現在這裡。
先看看阅读指南|Try the reading guide|先看看閱讀指南
少一点打扰，多一点沉浸。|Fewer distractions. More focus.|少一點打擾，多一點沉浸。
关闭提示|Dismiss|關閉提示
正在打开|Opening|正在開啟
松开，开始阅读|Drop to open|放開，開始閱讀
支持 PDF 文件，可同时打开多份文档|Drop one or more PDF files|支援 PDF 檔案，可同時開啟多份文件
这份文档需要密码|This document requires a password|這份文件需要密碼
密码不正确，请重新输入。|Incorrect password. Try again.|密碼不正確，請重新輸入。
输入文档的打开密码，继续阅读。|Enter the document password to continue.|輸入文件的開啟密碼，繼續閱讀。
文档密码|Document password|文件密碼
输入密码|Enter password|輸入密碼
取消|Cancel|取消
解锁文档|Unlock document|解鎖文件
帮助与快捷键|Help and shortcuts|說明與快捷鍵
关闭帮助|Close help|關閉說明
一个安静、轻巧的本地 PDF 阅读空间。|A lightweight, local PDF reader.|一個安靜、輕巧的本機 PDF 閱讀空間。
让操作更顺手|Keyboard shortcuts|讓操作更順手
搜索文档|Search document|搜尋文件
关闭当前文档|Close current document|關閉目前文件
放大 / 缩小|Zoom in / out|放大 / 縮小
适合宽度|Fit width|符合寬度
上一页 / 下一页|Previous / next page|上一頁 / 下一頁
第一页 / 最后一页|First / last page|第一頁 / 最後一頁
文档在本机解析，不上传到服务器。扫描件可以阅读，文字搜索需要文档本身包含文字。|PDFs are read locally. Translation and AI send text only when requested. Scans need a text layer for search.|文件在本機解析。翻譯與 AI 僅在使用時傳送文字。掃描件需要文字層才能搜尋。
部分页面无法提取文字，请尝试其他文档。|Could not read text from some pages.|部分頁面無法擷取文字，請嘗試其他文件。
(此页没有可提取的文字)|(No extractable text on this page)|(此頁沒有可擷取的文字)
展开章节|Expand section|展開章節
收起章节|Collapse section|收合章節
未命名章节|Untitled section|未命名章節
显示 / 隐藏侧边栏|Toggle sidebar|顯示 / 隱藏側邊欄
显示或隐藏侧边栏|Toggle sidebar|顯示或隱藏側邊欄
上一页|Previous page|上一頁
当前页码|Current page|目前頁碼
下一页|Next page|下一頁
缩小|Zoom out|縮小
缩小 (Ctrl −)|Zoom out (Ctrl −)|縮小 (Ctrl −)
缩放比例|Zoom|縮放比例
适合页面|Fit page|符合頁面
放大|Zoom in|放大
放大 (Ctrl +)|Zoom in (Ctrl +)|放大 (Ctrl +)
顺时针旋转|Rotate clockwise|順時針旋轉
旋转页面|Rotate page|旋轉頁面
文档内搜索 (Ctrl F)|Search document (Ctrl F)|文件內搜尋 (Ctrl F)
翻译全文（原文 / 中文并列）|Translate document side by side|翻譯文件（原文 / 中文並列）
翻译全文|Translate document|翻譯文件
AI 对话|AI chat|AI 對話
翻译与 AI 设置|Translation and AI settings|翻譯與 AI 設定
文档信息|Document information|文件資訊
文档目录|Outline|文件目錄
缩略图|Thumbnails|縮圖
搜索|Search|搜尋
搜索面板|Search panel|搜尋面板
页面预览|Page preview|頁面預覽
全文搜索|Full-text search|全文搜尋
搜索文档内容…|Search document…|搜尋文件內容…
搜索关键词|Search keywords|搜尋關鍵字
清空搜索|Clear search|清空搜尋
这份文档没有目录|This document has no outline|這份文件沒有目錄
可以切换到缩略图快速跳转|Use thumbnails to navigate|可以切換到縮圖快速跳轉
正在搜索…|Searching…|正在搜尋…
输入关键词，查找文档中的文字|Enter keywords to search this document|輸入關鍵字，尋找文件中的文字
处|matches|處
没有找到匹配内容|No matches found|沒有找到相符內容
扫描件需要 OCR 才能搜索文字|Scanned pages need OCR for text search|掃描件需要 OCR 才能搜尋文字
连续滚动阅读|Continuous scrolling|連續捲動閱讀
PDF 阅读区域|PDF reading area|PDF 閱讀區域
已到文档末尾|End of document|已到文件末尾
回到首页 ↑|Back to first page ↑|回到首頁 ↑
翻译|Translate|翻譯
关闭面板|Close panel|關閉面板
选中文字后右键翻译|Select text and right-click to translate|選取文字後按右鍵翻譯
也可以在阅读区右键选择“翻译当前页”，或点击工具栏的翻译按钮翻译全文。|Right-click to translate the current page, or use the toolbar for side-by-side translation.|也可以在閱讀區按右鍵選擇「翻譯目前頁」，或點擊工具列翻譯按鈕。
关闭文档信息|Close document information|關閉文件資訊
页数|Pages|頁數
文件大小|File size|檔案大小
作者|Author|作者
未提供|Not provided|未提供
标题|Title|標題
位置|Location|位置
内置阅读指南|Built-in reading guide|內建閱讀指南
通过浏览器打开|Opened in browser|透過瀏覽器開啟
打开其他文档|Open another document|開啟其他文件
翻译选中文字|Translate selected text|翻譯選取文字
引用选中内容问 AI|Ask AI about selection|引用選取內容問 AI
复制|Copy|複製
翻译当前页|Translate current page|翻譯目前頁
关闭并列翻译|Close side-by-side translation|關閉並列翻譯
翻译全文（并列显示）|Translate document (side by side)|翻譯文件（並列顯示）
关闭|Close|關閉
界面语言|Interface language|介面語言
简体中文|简体中文|简体中文
繁體中文|繁體中文|繁體中文
外观|Appearance|外觀
浅色模式|Light|淺色模式
深色模式|Dark|深色模式
默认翻译方式|Translation engine|預設翻譯方式
机器翻译（免费，不消耗 token）|Machine translation (free, no AI tokens)|機器翻譯（免費，不消耗 token）
AI 翻译（LLM 网关，翻译前会估算 token）|AI translation (LLM gateway, estimated tokens)|AI 翻譯（LLM 閘道，翻譯前估算 token）
LLM 网关（OpenAI 兼容接口）|LLM gateway (OpenAI-compatible)|LLM 閘道（OpenAI 相容介面）
接口地址|Endpoint URL|介面網址
隐藏 token|Hide token|隱藏 token
显示 token|Show token|顯示 token
模型|Model|模型
例如 gpt-4o-mini|For example, gpt-6.1-sol|例如 gpt-6.1-sol
AI 翻译与 AI 对话共用这组配置。API Key 仅保存在本机，文档内容只会在你主动使用 AI 功能时发送到上面的网关。|Translation and chat share these settings. The API token is stored locally. Text is sent to this gateway only when you use AI.|AI 翻譯與對話共用此設定。API token 僅存於本機，使用 AI 時才傳送文字至此閘道。
保存|Save|儲存
此页暂时无法渲染|Could not render this page|此頁暫時無法呈現
正在翻译…|Translating…|正在翻譯…
等待翻译|Waiting for translation|等待翻譯
中文翻译|Chinese translation|中文翻譯
机器|Machine|機器
继续翻译|Resume translation|繼續翻譯
暂停翻译|Pause translation|暫停翻譯
关闭翻译|Close translation|關閉翻譯
尚未配置 AI 网关|Configure the AI gateway first|尚未設定 AI 閘道
翻译失败|Translation failed|翻譯失敗
原文|Original|原文
译文|Translation|譯文
去设置|Open settings|前往設定
已复制|Copied|已複製
复制译文|Copy translation|複製譯文
正在读取文档…|Reading document…|正在讀取文件…
（文档没有可提取的文字，可能是扫描件）|(No extractable text; this may be a scanned document)|(文件沒有可擷取的文字，可能是掃描件)
AI 正在思考…|AI is thinking…|AI 正在思考…
（AI 没有返回内容）|(AI returned no content)|（AI 未傳回內容）
请求失败|Request failed|請求失敗
解释这段内容|Explain this passage|解釋這段內容
用通俗的话总结|Summarize in plain language|用白話總結
翻译并解释关键术语|Translate and explain key terms|翻譯並解釋關鍵術語
总结这份文档|Summarize this document|總結這份文件
列出关键要点|List the key points|列出關鍵要點
这一页在讲什么？|What is this page about?|這一頁在說什麼？
清空对话|Clear conversation|清空對話
先配置 AI 网关|Configure the AI gateway first|先設定 AI 閘道
填写 OpenAI 兼容接口地址、API Key 和模型后，就可以让 AI 分析这份文档。|Enter an OpenAI-compatible endpoint, API token and model to analyze this document.|填寫 OpenAI 相容介面網址、API token 與模型，即可讓 AI 分析此文件。
打开设置|Open settings|開啟設定
向 AI 提问|Ask AI|向 AI 提問
AI 会阅读文档内容来回答。选中文字后右键可直接引用提问。|AI answers using this document. Select text and right-click to quote it.|AI 會閱讀文件內容來回答。選取文字後按右鍵可引用提問。
引用：|Quote: |引用：
移除引用|Remove quote|移除引用
针对引用内容提问…|Ask about the quoted text…|針對引用內容提問…
询问关于这份文档的任何问题…|Ask about this document…|詢問關於這份文件的問題…
停止|Stop|停止
停止生成|Stop generating|停止產生
发送|Send|傳送
发送 (Enter)|Send (Enter)|傳送 (Enter)
`;
for (const row of rows.trim().split('\n')) {
  const [key, en, traditional] = row.split('|');
  messages.set(key, [en, traditional]);
}

export function t(source: string, values: Record<string, string | number> = {}) {
  const entry = messages.get(source);
  const text = language === 'zh-CN' ? source : entry ? entry[language === 'en' ? 0 : 1] : source;
  return text.replace(/\{(\w+)\}/g, (match, key: string) => String(values[key] ?? match));
}

export function setLanguage(next: Language) {
  if (language === next) return;
  language = next;
  document.documentElement.lang = next;
  listeners.forEach(listener => listener());
}

export function useLanguage() {
  return useSyncExternalStore(callback => { listeners.add(callback); return () => { listeners.delete(callback); }; }, () => language);
}
