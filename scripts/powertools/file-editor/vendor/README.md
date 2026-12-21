# Power Tools 편집기가 같이 쓰는 렌더러

편집기 패치(`scripts/powertools/file-editor.patch`)의 `documents.js` 가 쓰는 공개 라이브러리입니다.<br>
설치한 편집기 모드 폴더의 `vendor/` 에 이 폴더를 그대로 복사합니다(`docs/lsp-ko.md` 「설치한 mod 에 적용」).

<br>

**파일 및 하는 일**

| 파일 | 하는 일 |
|---|---|
| `docx-preview.min.js` | 워드(docx)를 HTML 쪽으로 그림 |
| `jszip.min.js` | docx-preview 가 docx(zip)를 풂 |
| `pdf.min.mjs` | PDF 쪽의 글을 읽음 |
| `pdf.worker.min.mjs` | pdf.js 의 읽기 본체 |
| `cmaps/` | 한중일 글꼴의 문자 표(CMap) |

<br>

**판 및 라이선스**

| 라이브러리 | 판 | 라이선스 |
|---|---|---|
| docx-preview | 0.4.1 | Apache-2.0 |
| JSZip | 3.10.2 | MIT(MIT · GPLv3 중 MIT) |
| pdf.js(pdfjs-dist) | 6.5.438 | Apache-2.0 |

<br>

**쓰는 곳**

- 윈도우에서 오피스가 없을 때 docx 를 쪽 그림으로 보이는 데 씁니다.
- Poppler 가 없는 윈도우에서 쪽 글 복사의 글을 읽는 데 씁니다.
- 둘 다 윈도우에 기본으로 있는 Edge 를 창 없이(headless) 띄워 돌리고, 페이지의 CSP 가 네트워크 요청을 막습니다.
- Edge 가 이 폴더의 파일을 파일 주소로 직접 읽으므로, 설치한 편집기 모드 폴더의 `vendor/` 자리에 둬야 합니다.
- 파일은 npm 에 올라온 묶음(`dist/` · `build/` · `cmaps/`)을 고치지 않고 그대로 둡니다.
- 라이선스 전문은 `LICENSE-docx-preview` · `LICENSE-jszip.md` · `LICENSE-pdfjs` 입니다.
