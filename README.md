<img src="docs/logo.png" width="112" alt="송작가 로고">

# 송작가 (Song Writer)

가사와 스타일을 적으면 **이 맥 안에서** 노래를 만들고, 그 노래의 **악보(멜로디 + 가사 + 코드)** 까지 자동으로 만들어 주는 프로그램입니다. 인터넷 서비스나 크레딧을 쓰지 않습니다.

![만들기 화면](docs/screenshot-main.jpg)
![악보 화면](docs/screenshot-score.jpg)

## 할 수 있는 일

- **노래 만들기**: 가사 + 스타일로 보컬 곡이나 연주곡을 만듭니다. 주제만 적으면 가사도 써 줍니다.
- **악보 자동 생성**: 만든 곡(또는 올린 음원)에서 보컬을 분리하고, 음높이를 추적해 피아노 큰보표 악보로 받아 적습니다. 가사는 음절 단위로 노래의 제자리에 붙습니다.
- **악보 고치기**: 음표·가사·코드를 화면에서 바로 고치고, 원곡과 함께 들으며 확인합니다.
- **악보 먼저 만들기**: 가사로 악보를 먼저 짓고, 그 악보를 따라 부르는 곡을 만듭니다.
- **악기 더하기(편곡)**: 가락과 코드만 있는 단순한 악보에 피아노·기타·베이스·드럼·현악 등을 붙여 풍성한 곡으로 만듭니다. 만들기 전에 미리 듣고, 악기별 MIDI로도 받을 수 있습니다.
- **박자·스윙 자동 판별**: 올린 음원의 박자(4/4, 3/4, 6/8)와 스윙·셔플 느낌을 들어 보고 정해, 읽기 쉬운 악보로 적습니다.
- **연주 검증**: 악보를 실제로 연주해 원곡과 얼마나 맞는지 수치로 보여 줍니다.
- **내보내기**: PDF, MusicXML, MIDI, WAV/MP3.
- 그 밖에 음성(글 읽기, 목소리 따라 하기), 효과음, 커버 그림.

자세한 사용법은 [사용 설명서](사용%20설명서.md)에 있습니다.

## 설치

1. [Releases](../../releases/latest)에서 `SongJakga-<버전>-arm64.dmg`를 받습니다.
2. DMG를 열고 「송작가」를 「Applications」 폴더로 끌어다 놓습니다.
3. 응용 프로그램 폴더에서 엽니다. 처음 열 때 "확인되지 않은 개발자" 경고가 나오면 **시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기**를 누릅니다. (애플 개발자 등록 없이 만든 앱이라 나오는 경고입니다)
4. 브라우저에 화면이 열리고 **처음 준비** 창이 뜹니다.
   - 모델 서버인 [MLX-Serve](https://github.com/ddalcu/mlx-serve)(무료)가 없으면 「MLX-Serve 내려받기」를 눌러 설치하고 한 번 실행합니다.
   - 「필수 항목 모두 받기」를 누르면 필요한 모델을 받습니다(약 14GB, 한 번만). 끊겨도 이어서 받습니다.

![처음 준비 화면](docs/screenshot-setup.jpg)

### 필요한 것

| 항목 | 조건 |
| --- | --- |
| 맥 | 애플 실리콘(M1 이상) |
| macOS | 26.2 이상 (MLX-Serve 조건) |
| 메모리 | 16GB 이상, 32GB 권장 |
| 디스크 | 빈 공간 20GB 이상 |
| 선택 | ffmpeg (MP3로 받기, WAV가 아닌 음원 올리기에 필요. `brew install ffmpeg`) |

곡과 모델은 `~/Library/Application Support/SongJakga/`에 저장됩니다. (예전 이름인 「로컬 작곡 스튜디오」 1.0.0을 쓰던 맥에서는 그때의 `LocalSongStudio` 폴더를 그대로 이어 씁니다)

## 소스에서 실행

Node.js 20 이상이 필요합니다.

```sh
npm install
npm start          # http://localhost:4170
```

또는 `송작가 열기.command`를 더블클릭합니다(더블클릭이 안 되면 터미널에서 `chmod +x "송작가 열기.command"`를 한 번 실행). 이렇게 실행하면 곡과 모델은 프로그램 폴더의 `data/`, `models/`에 저장됩니다.

## 설치 파일(DMG) 직접 만들기

```sh
zsh packaging/build.sh
# → dist/SongJakga-<버전>-arm64.dmg
```

Xcode 없이 맥 기본 도구(osacompile, codesign, hdiutil)만 씁니다. Node 실행 파일은 nodejs.org 공식 배포본을 받아 검사값을 확인한 뒤 앱에 넣습니다. 앱은 개발자 등록 없이 임시 서명(ad-hoc)만 되어 있습니다.

## 구조

| 폴더 | 내용 |
| --- | --- |
| `server/` | 로컬 서버(추가 부품은 `onnxruntime-node` 하나). 곡 만들기 작업 줄, 악보 받아 적기, 연주 검증, 처음 준비 |
| `server/dsp/` | 보컬 분리, 박자 추적, 음높이 추적(RMVPE), 음표 결정(격자 비터비), 가사 강제 정렬(CTC) |
| `web/` | 화면(빌드 과정 없는 순수 JS). `score-core.js`는 악보 데이터 ↔ ABC/MusicXML/MIDI |
| `packaging/` | 맥 앱과 DMG를 만드는 스크립트 |
| `test/` | 개발하면서 쓴 측정·시험 스크립트 (보관함의 곡이 있어야 돌아갑니다) |

## 알아 둘 점

- 자동 악보는 목소리의 음높이를 받아 적은 것이라 완벽하지 않습니다. 원곡과 멜로디를 함께 틀어 듣고 틀린 음표를 고치는 방식으로 씁니다.
- 곡을 만드는 품질과 속도는 맥의 사양과 MLX-Serve에 올라간 모델에 따라 달라집니다. 32GB 맥에서 2분 반짜리 2곡과 악보까지 약 5분 걸립니다.
- 함께 쓰는 프로그램과 모델의 이용 조건은 [THIRD_PARTY.md](THIRD_PARTY.md)에 정리했습니다. 가사 맞춤 모델(MMS)은 비상업용입니다.

---

**English summary.** A fully local Suno-style song studio for Apple Silicon Macs. It generates songs from lyrics and a style prompt (ACE-Step 1.5 through [MLX-Serve](https://github.com/ddalcu/mlx-serve)), then transcribes each song into an editable piano score with lyrics and chords (vocal separation, RMVPE pitch tracking, beat-grid Viterbi note decoding, CTC forced alignment of lyrics). It can also compose a score first and generate a song that follows it. Install the DMG from Releases, open the app, and the first-run screen downloads the models. The UI is in Korean.
