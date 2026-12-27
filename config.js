'use strict';
/* 배포 설정 — 카카오맵 JavaScript 키 주입 자리.
   키 값은 코드 저장소에 직접 쓰지 않는다. 배포(빌드) 단계에서
   KAKAO_JS_KEY 값을 주입하면 로드뷰 실사 풍경이 켜지고,
   비어 있으면 앱은 '실사 풍경이 들어갈 자리' 안내로 동작한다.
   주의: JavaScript 키는 브라우저에서 보이는 공개 키이며,
   카카오 개발자 콘솔에 등록한 도메인에서만 동작한다. */
window.GEUTTAE_CONFIG = {
  KAKAO_JS_KEY: ''
};
