# Nemogrim - AI 기반 멀티미디어 관리 플랫폼

Nemogrim은 AI 기술을 활용한 이미지 생성 및 관리, 로컬 영상 감상과 편집, 유튜브 뮤직 재생목록 관리, 파일 탐색과 미리보기를 위한 통합 플랫폼입니다. pnpm workspace를 기반으로 한 monorepo 구조로 구성되어 있으며, 각 앱은 독립적으로 실행 가능하면서도 공통 기술 스택을 공유합니다.

## 🏗️ 프로젝트 구조

```
nemogrim/
├── apps/
│   ├── file/                   # 미리보기 중심 파일 탐색기 (Tauri)
│   │   ├── src-tauri/          # 파일 목록, 실행, HWP 엔진, 미리보기 처리기 (Rust)
│   │   └── src/                # React 19 화면
│   ├── imagene/                 # AI 이미지 생성 및 관리 시스템
│   │   ├── api/                # FastAPI 백엔드
│   │   │   ├── app/
│   │   │   │   ├── main.py     # API 엔드포인트
│   │   │   │   ├── db.py       # 데이터베이스 모델
│   │   │   │   ├── service/    # 비즈니스 로직
│   │   │   │   └── utils/      # AI 유틸리티
│   │   │   └── pyproject.toml  # Python 의존성
│   │   └── ui/                 # React 프론트엔드
│   │       ├── src/
│   │       │   ├── App.jsx     # 메인 컴포넌트
│   │       │   ├── components/ # UI 컴포넌트
│   │       │   └── api/        # API 클라이언트
│   │       └── package.json    # Node.js 의존성
│   ├── music/                  # 유튜브 뮤직 플레이어 + 재생목록 관리 데스크톱 앱 (Electron)
│   │   ├── src/                # main, preload, renderer, shared
│   │   └── data/               # 개발 모드의 로그인 세션과 로컬 DB (Git 제외)
│   ├── score/                  # 작곡 + 샘플 악기 + 악보 추출 데스크톱 앱 (Electron)
│   │   ├── src/                # main, preload, renderer, shared
│   │   └── data/               # 개발 모드의 곡, 샘플, 채보 엔진 (Git 제외)
│   └── video/                  # 영상 플레이어 + 컷 편집 데스크톱 앱 (Electron)
│       ├── src/main/           # DB, 파일 검색, FFmpeg, 내보내기
│       ├── src/preload/        # 화면에 공개하는 IPC
│       ├── src/renderer/       # React 19 화면
│       ├── src/shared/         # 공용 타입과 타임라인 계산
│       └── data/               # 개발 모드의 로컬 DB와 썸네일 (Git 제외)
├── releases/                   # 독립 실행 배포본 (Git 제외)
├── scripts/                    # Electron 앱 배포본 만들기
├── package.json                # 루트 패키지 설정
├── pnpm-workspace.yaml         # pnpm workspace 설정
└── README.md                   # 프로젝트 문서
```

## 🚀 주요 앱

### 1. Imagene - AI 이미지 생성 및 관리 시스템

Stable Diffusion 기반의 AI 이미지 생성 및 관리 시스템으로, 연구자와 아티스트가 대량의 이미지를 효율적으로 생성하고 체계적으로 관리할 수 있도록 돕는 전문 도구입니다.

#### 주요 기능
- **AI 이미지 생성**: Stable Diffusion XL 모델을 사용한 고품질 이미지 생성
- **고급 파라미터 제어**: Seed, Steps, CFG 등 다양한 생성 파라미터 설정
- **자동 반복 생성**: 대량의 데이터셋 구축을 위한 자동화된 이미지 생성
- **프롬프트 생성기**: 효과적인 프롬프트 생성을 위한 키워드 관리 시스템
- **이미지 관리**: 그리드 갤러리, 키워드 검색, 그룹화 기능
- **통계 분석**: 생성 파라미터, 프롬프트 길이, 키워드 빈도 분석
- **DNA 기반 생성**: 유전 알고리즘을 활용한 이미지 생성 최적화

#### 기술 스택
- **Backend**: FastAPI, SQLAlchemy, PostgreSQL + pgvector, PyTorch, SentenceTransformers
- **Frontend**: React 18, RSuite, Recharts, Context API

### 2. Video - 영상 플레이어 + 컷 편집

로컬 영상을 복사하지 않고 경로만 등록해 보고 정리하며, 여러 영상의 구간을 이어붙여 나만의 영상을 만드는 데스크톱 앱입니다. 자세한 내용은 [apps/video/README.md](apps/video/README.md)를 참조하세요.

#### 주요 기능
- **간편한 등록**: 파일과 폴더를 창에 끌어다 놓아 추가
- **폭넓은 재생**: 직접 재생할 수 없는 형식은 FFmpeg로 실시간 변환
- **정리**: 탐색용 제목, 메모, 태그, 검색과 태그 조합 필터, 표/타일 보기
- **구간 즐겨찾기**: 영상의 특정 구간을 제목·설명·태그와 함께 등록
- **컷 편집**: 여러 영상의 구간을 타임라인에서 이어붙이고 MP4로 내보내기

#### 기술 스택
- Electron, React 19, TypeScript, SQLite(`node:sqlite`), FFmpeg

### 3. Music - 유튜브 뮤직 플레이어 + 재생목록 관리

내 유튜브 뮤직 계정으로 음악을 듣고 재생목록을 편집·분석하는 데스크톱 앱입니다. 비공식 API를 쓰는 개인용 앱입니다. 자세한 내용은 [apps/music/README.md](apps/music/README.md)를 참조하세요.

#### 주요 기능
- **재생**: 대기열, 셔플, 반복, 스펙트럼이 있는 작은 플레이어 창
- **재생목록 편집**: 여러 곡 추가·이동·삭제, 순서 저장, 중복 정리, 실행 취소 (계정에 반영)
- **정리**: 재생목록 폴더, 곡 태그와 메모, 조건으로 자동 구성하는 목록
- **통계**: 재생 기록 분석, 통계 기준 정렬과 필터

#### 기술 스택
- Electron, React 19, TypeScript, SQLite(`node:sqlite`), youtubei.js

### 4. File - 미리보기 중심 파일 탐색기

폴더를 둘러보며 한글(HWP/HWPX), Office, PDF, 마크다운, 이미지 등을 바로 미리보고, 텍스트는 그 자리에서 고치고, 파일을 정리하는 데스크톱 앱입니다. 자세한 내용은 [apps/file/README.md](apps/file/README.md)를 참조하세요.

#### 주요 기능
- **미리보기**: 방향키로 넘기며 문서, 이미지, 영상, 코드를 확인
- **한글 문서**: 한글을 켜지 않고 보기, 본문 검색, 글자 복사
- **실행**: 더블클릭이나 Enter로 연결된 프로그램에서 열기
- **텍스트 편집**: 메모, 코드, 마크다운을 미리보기에서 바로 고치고 저장
- **탭과 즐겨찾기**: 여러 폴더를 탭으로 열고 자주 쓰는 폴더를 고정
- **터미널**: 탭마다 PowerShell 하나. 목록과 현재 폴더가 서로를 따라감
- **파일 작업**: 복사, 이동, 이름 바꾸기, 삭제, 실행 취소

#### 기술 스택
- Tauri 2, Rust, rhwp, React 19, TypeScript, pdf.js, CodeMirror, xterm.js

### 5. Score - 작곡 + 샘플 악기 + 악보 추출

피아노 롤로 작곡하고, 등록한 샘플의 음정을 바꿔 여러 악기로 연주하며, 음원에서 악보를 추출해 MIDI로 저장하는 데스크톱 앱입니다. 자세한 내용은 [apps/score/README.md](apps/score/README.md)를 참조하세요.

#### 주요 기능
- **작곡**: 피아노 롤, 트랙, 템포·박자·조 변화, 박자 맞추기, 오선보 보기
- **샘플 악기**: 소리 파일 하나로 악기 만들기, 무료 관현악 샘플 받기
- **악보 추출**: 합주 음원에서 악기별 음표 추출 (비상업용 모델)
- **파일 교환**: MIDI, MusicXML 읽기·쓰기와 WAV, MP3, PDF 악보 저장

#### 기술 스택
- Electron, React 19, TypeScript, SQLite(`node:sqlite`), Web Audio, Verovio, MuScriptor, FFmpeg

## 🛠️ 공통 기술 스택

### Backend
- **FastAPI**: 고성능 Python 웹 프레임워크
- **SQLAlchemy**: ORM 및 데이터베이스 관리
- **Poetry**: Python 패키지 관리

### Frontend
- **React 19**: 최신 React 버전
- **Vite**: 빠른 개발 서버 및 빌드 도구
- **Axios**: HTTP 클라이언트
- **RSuite**: UI 컴포넌트 라이브러리

## 🚀 설치 및 실행

### 사전 요구사항
- Python 3.11 이상
- Node.js 18 이상
- Poetry (Python 패키지 관리자)
- pnpm (Node.js 패키지 관리자)

### 1. 프로젝트 클론 및 의존성 설치

```bash
# 프로젝트 클론
git clone <repository-url>
cd nemogrim

# 루트 의존성 설치
pnpm install
```

### 2. Imagene 앱 설정

```bash
# 백엔드 설정
cd apps/imagene/api
poetry install

# 프론트엔드 설정
cd apps/imagene/ui
pnpm install
```

### 3. Video 앱 설정

루트의 `pnpm install`에 포함됩니다. PATH에서 실행 가능한 `ffmpeg`와 `ffprobe`가 필요하고, Electron 실행 파일은 처음 실행할 때 내려받습니다.

### 4. Music 앱 설정

루트의 `pnpm install`에 포함됩니다. 유튜브 뮤직 Premium 계정이 필요하며, 앱을 켠 뒤 로그인합니다.

### 5. File 앱 설정

루트의 `pnpm install`에 포함됩니다. 빌드하려면 [Rust](https://rustup.rs)와 Visual Studio Build Tools의 C++ 도구가 필요합니다.

### 6. Score 앱 설정

루트의 `pnpm install`에 포함됩니다. PATH에서 실행 가능한 `ffmpeg`와 `ffprobe`가 필요합니다. 관현악 샘플과 채보 엔진은 앱 안에서 받습니다.

### 7. 환경 변수 설정

#### Imagene 앱
1. `apps/imagene/api/env.example` 파일을 참고하여 `apps/imagene/api/.env` 파일 생성
2. 실제 데이터베이스 정보로 수정

```bash
cp apps/imagene/api/env.example apps/imagene/api/.env
# .env 파일을 편집하여 실제 값으로 수정
```

**⚠️ 보안 주의사항**: 
- 실제 비밀번호와 데이터베이스 정보는 절대 Git에 커밋하지 마세요
- `.env` 파일은 `.gitignore`에 포함되어 있어 자동으로 제외됩니다

### 8. 데이터베이스 설정

#### Imagene (PostgreSQL + pgvector)
```sql
CREATE EXTENSION IF NOT EXISTS vector;
```

#### Video (SQLite)
`%LOCALAPPDATA%\Nemogrim Video\video.sqlite3`에 자동으로 생성되며 별도 설정 불필요 (개발 모드는 `apps/video/data`)

#### Music (SQLite)
`%LOCALAPPDATA%\Nemogrim Music\music.sqlite3`에 자동으로 생성되며 별도 설정 불필요 (개발 모드는 `apps/music/data`)

#### Score (SQLite)
`%LOCALAPPDATA%\Nemogrim Score\score.sqlite3`에 자동으로 생성되며 별도 설정 불필요 (개발 모드는 `apps/score/data`)

### 9. 애플리케이션 실행

#### Windows에서 실행 (배치 파일 사용)
```bash
# Imagene 앱 실행
run_imagene.bat

# Video 앱 설치 및 업데이트 (처음 한 번, 코드를 고친 뒤)
install_video.bat

# Music 앱 설치 및 업데이트 (처음 한 번, 코드를 고친 뒤)
install_music.bat

# File 앱 설치 및 업데이트 (처음 한 번, 코드를 고친 뒤)
install_file.bat

# Score 앱 설치 및 업데이트 (처음 한 번, 코드를 고친 뒤)
install_score.bat
```

Video, Music, File, Score 앱은 한 번 빌드하면 루트에 `Nemogrim Video`처럼 앱 이름으로 된 바로가기가 생기고, 이후에는 이 바로가기로 터미널 없이 실행합니다.

빌드할 때마다 독립 실행되는 배포본이 `releases`에 만들어지고, 바로가기는 이 배포본을 엽니다. `releases`는 저장소에 올리지 않습니다.

| 앱 | 실행 파일 | 다른 PC로 옮길 것 |
|---|---|---|
| Video | `releases/video/nemogrim-video.exe` | `video` 폴더 전체 (FFmpeg 포함) |
| Music | `releases/music/nemogrim-music.exe` | `music` 폴더 전체 |
| Score | `releases/score/nemogrim-score.exe` | `score` 폴더 전체 (FFmpeg 포함) |
| File | `releases/file/nemogrim-file.exe` | 실행 파일 하나 |

앱이 켜져 있으면 배포본을 바꿀 수 없으므로 닫고 빌드하세요. Video, Music, Score 폴더는 빌드할 때 통째로 바뀌니 다른 파일을 넣어 두지 마세요.

#### 수동 실행

**Imagene 앱:**
```bash
# 백엔드 (포트 8000)
cd apps/imagene/api
poetry run uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

# 프론트엔드 (포트 5173)
cd apps/imagene/ui
pnpm run dev
```

**Video 앱:**
```bash
# 빌드 후 실행
pnpm start

# 개발 모드 (화면 코드 자동 반영)
pnpm dev
```

**Music 앱:**
```bash
pnpm build:music
pnpm dev:music
```

**File 앱:**
```bash
pnpm build:file
pnpm dev:file
```

**Score 앱:**
```bash
pnpm build:score
pnpm dev:score
```

### 10. 접속 정보

#### Imagene 앱
- **프론트엔드**: http://localhost:5173
- **백엔드 API**: http://localhost:8000
- **API 문서**: http://localhost:8000/docs

#### Video, Music, File, Score 앱
- 데스크톱 창으로 실행되며 접속 주소가 없습니다.

## 📊 주요 API 엔드포인트

### Imagene API
- `POST /add-figure/` - 새 이미지 추가
- `POST /update-figure/` - 이미지 정보 업데이트
- `GET /get-figure/{figure_id}` - 특정 이미지 조회
- `GET /delete-figure/{figure_id}` - 이미지 삭제
- `GET /random-prompt/` - 랜덤 프롬프트 생성
- `POST /figures-from-prompt/` - 프롬프트로 유사 이미지 검색
- `POST /generate-image/` - AI 이미지 생성
- `POST /generate-offsprings/` - DNA 기반 이미지 생성
- `GET /statistics/` - 이미지 생성 통계 조회

## 🎯 주요 기능 상세

### AI 이미지 생성 (Imagene)
- Stable Diffusion XL 모델을 사용한 고품질 이미지 생성
- Seed, Steps, CFG 등 다양한 생성 파라미터 제어
- 자동 반복 생성으로 대량 데이터셋 구축
- DNA 기반 유전 알고리즘을 활용한 이미지 생성 최적화
- 프롬프트 생성기와 키워드 관리 시스템

## 🔧 개발 가이드

### 새로운 앱 추가
1. `apps/` 디렉토리에 새 앱 폴더 생성
2. `pnpm-workspace.yaml`에 새 앱 경로 추가
3. 앱별 `package.json` 및 `pyproject.toml` 설정
4. 공통 기술 스택 활용
5. 환경변수 예시 파일 (`env.example`) 생성

### 기존 앱 수정
각 앱은 독립적으로 개발 가능하며, 공통 컴포넌트나 유틸리티는 루트 레벨에서 관리할 수 있습니다.

### 보안 가이드라인
- 민감한 정보(비밀번호, API 키 등)는 절대 소스 코드에 하드코딩하지 마세요
- 환경변수를 통해 설정을 관리하세요
- `.env` 파일은 `.gitignore`에 포함되어 있어야 합니다
- 공개 저장소에 업로드하기 전에 민감정보 검토를 수행하세요

## 🐛 문제 해결

### 일반적인 문제들

1. **포트 충돌**
   - 각 앱이 다른 포트를 사용하도록 설정 확인
   - Imagene: 8000 (백엔드), 5173 (프론트엔드)
   - Video: 5174, Music: 5175, File: 5177, Score: 5178 (개발 모드에서만 사용)

2. **데이터베이스 연결 오류**
   - 환경 변수 설정 확인
   - PostgreSQL 서비스 실행 상태 확인
   - pgvector 확장 설치 확인
   - CUDA 지원 GPU 확인 (Imagene 앱)

3. **의존성 설치 오류**
   - Poetry 버전 확인 (`poetry --version`)
   - pnpm 버전 확인 (`pnpm --version`)
   - Node.js 버전 확인 (`node --version`)

## 🤝 기여하기

1. 이 저장소를 포크합니다
2. 기능 브랜치를 생성합니다 (`git checkout -b feature/amazing-feature`)
3. 변경사항을 커밋합니다 (`git commit -m 'Add some amazing feature'`)
4. 브랜치에 푸시합니다 (`git push origin feature/amazing-feature`)
5. Pull Request를 생성합니다

## 📄 라이선스

이 프로젝트는 MIT 라이선스 하에 배포됩니다. 자세한 내용은 [LICENSE](LICENSE) 파일을 참조하세요.

### 라이선스 요약
- **사용**: 개인 및 상업적 목적으로 자유롭게 사용 가능
- **수정**: 소스 코드 수정 및 배포 가능
- **배포**: 수정된 버전의 배포 가능
- **조건**: 원본 라이선스 및 저작권 고지 필요
- **책임**: 소프트웨어는 "있는 그대로" 제공되며, 어떠한 보증도 없음

## 👨‍💻 개발자

- **Jaehak Lee** - 프로젝트 개발자
- 이메일: leejaehak87@gmail.com

## 🔄 업데이트 로그

- **v1.0.0**: 초기 버전 - Imagene 및 Video 앱 통합
- **v0.0.1**: Imagene 앱 - AI 이미지 생성 및 관리 기능 구현
- **v0.1.0**: Video 앱 - Electron 기반 플레이어와 컷 편집기로 새로 작성
- **v0.0.1**: Video 앱 - 비디오 관리 및 시청 기록 기능 구현 (이후 제거)

---

**참고**: 이 애플리케이션은 로컬 환경에서 실행되도록 설계되었습니다. 프로덕션 환경에서 사용하려면 적절한 보안 설정과 데이터베이스 최적화가 필요합니다.
