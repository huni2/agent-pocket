# 실제 연결 구조

Android PWA → HTTPS 개인 중계 Worker → 노트북의 outbound 연결 → localhost 커넥터 → Windows 콘솔 브리지 → 기존 Codex·Claude 터미널.

![연결 구조](assets/architecture.svg)

1. Windows 관리 화면은 노트북에서만 기기 승인과 세션·폴더 권한을 변경합니다.
2. Android 앱은 QR로 확인한 노트북 키로 요청 본문을 암호화합니다.
3. Worker는 암호문을 노트북의 연결로 전달합니다. 평문 API는 공개하지 않습니다.
4. 노트북은 암호화 채널, 패스키 세션, 등록 기기 키, 세션·폴더 권한을 확인합니다.
5. 입력 직전에 프로세스 시작 ID와 화면 revision을 다시 확인합니다. 화면이 바뀌면 전송을 거절합니다.

승인 전 휴대폰, 보기 전용 기기, 다른 세션, 허용되지 않은 프로젝트 경로에는 입력 권한이 없습니다. 기본 정적 앱 호스트의 신뢰 한계는 SECURITY.md에 별도로 설명합니다.
