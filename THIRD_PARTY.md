# 함께 쓰는 프로그램과 모델

이 저장소의 코드에는 아래 프로그램이 들어 있거나, 실행할 때 아래 프로그램·모델을 내려받아 씁니다. 각자의 이용 조건을 따릅니다.

## 저장소·설치 파일에 들어 있는 것

| 이름 | 쓰임 | 이용 조건 |
| --- | --- | --- |
| [abcjs](https://github.com/paulrosen/abcjs) (`web/vendor/abcjs-basic-min.js`) | 악보 그리기 | MIT |
| [ONNX Runtime](https://github.com/microsoft/onnxruntime) (`onnxruntime-node`, 설치 파일에 포함) | 악보용 모델 실행 | MIT |
| [Node.js](https://nodejs.org) (설치 파일에 포함) | 프로그램 실행 | MIT 외 (앱 안의 `node/LICENSE` 참고) |

## 따로 설치하는 것

| 이름 | 쓰임 | 이용 조건 |
| --- | --- | --- |
| [MLX-Serve](https://github.com/ddalcu/mlx-serve) | 작곡·작사·받아쓰기 모델을 돌리는 모델 서버 | MIT |

## 처음 준비 때 내려받는 모델 (저장소와 설치 파일에는 들어 있지 않습니다)

| 모델 | 쓰임 | 받는 곳 | 이용 조건 |
| --- | --- | --- | --- |
| ACE-Step 1.5 XL Turbo (MLX 4bit) | 작곡, 악보로 곡 만들기 | `ddalcu/ACE-Step-1.5-XL-Turbo-MLX-Serve-4bit`, `-8bit`(fsq) | MIT |
| Gemma 3 12B (MLX 4bit) | 작사 | `mlx-community/gemma-3-12b-it-4bit` | Gemma 이용 약관 |
| Qwen3-ASR 0.6B | 가사 받아쓰기 | `mlx-community/Qwen3-ASR-0.6B-8bit` | 모델 카드 참고 |
| Kim_Vocal_2 (MDX-Net) | 보컬 분리 | `seanghay/uvr_models` | UVR 공개 모델 (모델 카드에 조건 표기 없음) |
| RMVPE | 노래 음높이 추적 | `lj1995/VoiceConversionWebUI` | MIT |
| MMS 강제 정렬 (ONNX) | 가사 맞춤 | `onnx-community/mms-300m-1130-forced-aligner-ONNX` | **CC-BY-NC 4.0 (비상업용)** |
| Qwen3-TTS, Stable Audio 3 Small SFX, FLUX.2 klein 4B | 음성·효과음·커버 그림 (선택) | 각 모델 카드 | 각 모델 카드 참고 |

만든 곡을 상업적으로 쓰려면 위 모델들의 이용 조건을 직접 확인해 주세요. 특히 가사 맞춤 모델은 비상업용입니다(악보의 가사 위치를 정하는 데만 쓰이며, 없어도 프로그램은 동작합니다).
