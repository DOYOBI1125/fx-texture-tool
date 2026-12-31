**한국어** | [English](README.en.md)

# FX Texture Tool — Photoshop 플러그인

## 개요

**이펙트 텍스처를 만들 때마다 거치던 귀찮은 과정들을 원클릭으로 담았습니다.**

레이어를 하나씩 내보내고, 다른 툴로 합치고, 칸에 맞춰 배치하던 일을 이제 Photoshop 안에서 끝냅니다.

<img src="docs/images/home.png" alt="FX Texture Tool 홈 화면" width="310">

## 설치

1. [FX-Texture-Tool-1.0.23.ccx](release/FX-Texture-Tool-1.0.23.ccx?raw=true)를 내려받아 더블 클릭합니다.
2. Creative Cloud 데스크톱이 열리면 **설치**, 이어서 **확인**을 누릅니다.
3. Photoshop에서 **플러그인(Plugins)** 메뉴의 **FX Texture Tool**을 엽니다.

<img src="docs/images/install-ko.png" alt="설치 순서: 파일 더블 클릭, 설치, 확인, 플러그인 메뉴에서 FX Texture Tool 열기" width="340">

## 지원 버전

Photoshop 26.0 이상이 필요합니다.

## 사용

홈에서 카드를 누르면 해당 기능이 시작됩니다. RGB 8/16비트 문서를 기준으로 합니다.

### Dissolve Texture

<img src="docs/images/dissolve-demo.gif" alt="레이어를 그리고 SDF로 합쳐 디졸브하는 과정" width="100%">

<img src="docs/images/dissolve-panel.png" alt="Dissolve 화면" width="250">

1. 맨 아래 레이어에 흰색으로 전체 모양을 그립니다. 그 레이어를 복제해 지우개로 조금씩 지우는 일을 반복하며 위로 쌓습니다. 보통 4~8겹이 적당합니다. 위 레이어의 모양은 아래 레이어의 모양 안에 있어야 하며, 빈 레이어가 있으면 결과를 만들지 않고 레이어 이름을 알려 줍니다.
2. 목록에서 사용할 레이어를 확인합니다. 고를 수 있는 레이어는 모두 체크되어 있고, `Select All`로 한 번에 바꿀 수 있습니다. 배경·숨김·잠금 레이어는 고를 수 없습니다. 최대 32장입니다.
3. 필요하면 `Distribute Opacity`를 눌러 아래에서 위로 불투명도를 고르게 나눕니다.
4. `Create Dissolve Texture`를 누르면 문서 맨 위에 결과가 추가됩니다. 파일 저장은 Photoshop에서 직접 합니다.

레이어를 만들거나 지우면 목록이 따라 바뀝니다. `Refresh`로 다시 읽을 수도 있습니다. 마스크·클리핑·효과·혼합 모드를 쓴 레이어는 지원하지 않습니다. 패널 메뉴의 `Advanced Dissolve Options`에는 실루엣 기준, 타이밍, 빈 레이어 준비, 어니언 스킨이 있습니다.

### Flowmap

<img src="docs/images/flowmap-demo.gif" alt="UV를 픽셀 유동화로 문질러 플로우맵을 만들고 텍스처가 흐르는 과정" width="100%">

1. 원하는 크기의 문서를 연 상태에서 `Flowmap` 카드를 누릅니다.
2. UV를 채운 별도 문서가 만들어지고 Liquify 창이 열립니다. 첫 실행에는 `FlowMap` 액션 세트가 Actions 패널에 등록됩니다.
3. 문질러 흐름을 만들고 **OK**를 누르면 새 문서의 `FinalFlowmap` 레이어가 결과입니다. 원본 문서는 바꾸지 않으며 자동 저장하지 않습니다.

### Frame Sequence

<img src="docs/images/sequence-demo.gif" alt="프레임을 그리고 3x3 시트로 만들어 재생하는 과정" width="100%">

<img src="docs/images/sequence-panel.png" alt="Frame Sequence 화면" width="250">

1. `Frame Sequence` 카드를 누릅니다. 애니메이션이 없으면 프레임 4장(`Frame 01`~`04`)을 만들고 Timeline을 엽니다. 비디오 타임라인 문서는 바꾸지 않습니다.
2. 프레임마다 그림을 그립니다. 더 필요하면 Timeline에서 프레임 하나를 고르고 `Add Next Frame`을 누릅니다.
3. `Create Frame Sheet`를 누르면 정사각 격자 시트 레이어가 추가됩니다. 빈 칸은 검정입니다.

### Copy Unreal Material

플로우맵을 쓰는 머티리얼 노드를 클립보드에 복사합니다. Unreal 머티리얼 그래프에 붙여 넣으면 텍스처 칸이 비어 있습니다. `FlowMap`과 `MainTexture`에 텍스처를 지정하고 출력에 연결합니다.

## 출처

Flowmap 기능은 Epic Games의 FlowMap Photoshop 액션(`plugin/resources/FlowMap.atn`, 설치 파일에도 포함)을 사용합니다. 출처는 Epic Games의 글 [Photoshop Generated Flow Maps](https://www.unrealengine.com/blog/photoshop-generated-flow-maps)입니다. 이 파일의 권리는 Epic Games에 있습니다. 자세한 내용은 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)를 봅니다.

## 개발

Node.js 20 이상에서 `node --test tests/*.test.js`로 테스트를 실행합니다.

움짤은 기능 설명용으로 만든 그림이며, 패널 화면과 설치 안내 그림은 실제 화면을 캡처한 것입니다.
