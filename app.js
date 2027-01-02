'use strict';

const state = {
  lat: 37.5826, // 혜화동 부근 기본값
  lon: 127.0019,
  level: 3, // 카카오맵 확대 레벨(작을수록 확대)
  placeName: '서울 종로구 혜화동 부근',
  step: 0,
  era: 'now'
};

const $ = (id) => document.getElementById(id);
const els = {
  fontBtn: $('fontBtn'), uploadBtn: $('uploadBtn'), photoInput: $('photoInput'),
  searchForm: $('searchForm'), searchInput: $('searchInput'), searchStatus: $('searchStatus'),
  results: $('results'), map: $('map'), placeName: $('placeName'),
  compareOld: $('compareOld'), compareNow: $('compareNow'),
  compareSlider: $('compareSlider'), compareLine: $('compareLine'),
  walkScene: $('walkScene'), walkMap: $('walkMap'),
  walkStepLabel: $('walkStepLabel'), walkMemory: $('walkMemory'), stepCount: $('stepCount'),
  memoryForm: $('memoryForm'), memoryInput: $('memoryInput'), memoryList: $('memoryList')
};


/* ===== 카카오 로드뷰 실사 풍경 =====
   키는 config.js의 KAKAO_JS_KEY 설정값으로 배포 단계에서 주입한다(코드에 직접 쓰지 않음).
   키가 없거나, 도메인이 카카오 콘솔에 등록되지 않았거나, 가까운 로드뷰가 없으면
   오류로 죽지 않고 '실사 풍경이 들어갈 자리' 안내를 그대로 둔다. */
const KAKAO_JS_KEY = (window.GEUTTAE_CONFIG && window.GEUTTAE_CONFIG.KAKAO_JS_KEY) || '';
let kakaoSdkPromise = null;
const roadviewInstances = {};
const kakaoMapInstances = {};  // containerId -> {map, marker}   // containerId -> kakao.maps.Roadview
const roadviewTokens = {};      // containerId -> 최신 요청 번호(늦게 온 응답 무시)
/* panoId 조회는 한 번에 하나씩만 한다.
   처음 열 때 장소·비교·골목·산책 네 곳이 같은 RoadviewClient로 동시에 조회하면
   콜백이 서로 덮여 응답이 오지 않거나 null로 떨어질 수 있다(혜화역 한복판에서도
   '로드뷰 없음'이 뜨던 원인). 같은 좌표 결과는 캐시해 한 번만 조회한다. */
let panoQueue = Promise.resolve();
const panoCache = {};           // 'lat,lon'(소수 4자리) -> {panoId} 성공 결과만 캐시

function loadKakaoSdk() {
  if (!KAKAO_JS_KEY) return Promise.reject(new Error('no-key'));
  if (window.kakao && window.kakao.maps && window.kakao.maps.Roadview && window.kakao.maps.services) return Promise.resolve();
  if (kakaoSdkPromise) return kakaoSdkPromise;
  kakaoSdkPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('sdk-timeout')), 8000);
    const script = document.createElement('script');
    script.src = 'https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&libraries=services&appkey=' + encodeURIComponent(KAKAO_JS_KEY);
    script.onload = () => {
      try {
        window.kakao.maps.load(() => { clearTimeout(timer); resolve(); });
      } catch (e) { clearTimeout(timer); reject(e); }
    };
    script.onerror = () => { clearTimeout(timer); reject(new Error('sdk-load-failed')); };
    document.head.appendChild(script);
  });
  // 실패하면 다음 시도에서 다시 불러올 수 있게 캐시를 비운다.
  kakaoSdkPromise.catch(() => { kakaoSdkPromise = null; });
  return kakaoSdkPromise;
}

const ROADVIEW_STATUS = {
  placeRoadview: 'placeRoadviewStatus',
  compareRoadview: 'compareRoadviewStatus',
  walkRoadview: 'walkRoadviewStatus',
  courseRoadview: 'courseRoadviewStatus'
};
function roadviewFallback(container, statusEl, message) {
  container.classList.remove('has-roadview');
  if (container.parentElement) container.parentElement.classList.remove('has-roadview');
  // 로드뷰 레이어는 CSS(.has-roadview 유무)로 숨긴다. 카카오가 만든 내부 div의
  // display를 직접 끄면 다음 setPanoId 때 크기 0으로 남아 실사가 안 뜬다.
  if (container.id === 'courseRoadview') $('sceneryLabel').textContent = '실사 풍경이 들어갈 자리';
  if (statusEl) statusEl.textContent = message;
}

/* containerId 자리에 (lat, lon)에서 가장 가까운 로드뷰 실사 풍경을 띄운다.
   - 반경을 50m→100m→200m→400m로 넓혀 가며 찾는다. 카카오 공식 예제가 50m이고,
     반경을 800m처럼 크게 잡으면 있는 로드뷰도 null로 돌아오는 사례가 보고돼 있다.
   - 결과는 이유를 구분해 돌려준다: found(찾음) / none(모든 반경에서 null=진짜 없음)
     / timeout(응답 없음) / error(예외). 시간초과를 '없음'으로 표시하면 안 된다.
   - 컨테이너가 화면에 보이는 상태(크기>0)에서 Roadview를 만든다.
     display:none/크기 0에서 만들면 카카오가 0px로 초기화해 실사가 안 뜬다. */
function findNearestPanoId(position, radii, waitMs) {
  /* 반경을 순서대로 기다리면 미리보기 환경에서 응답이 늦을 때
     4초 x 4반경 x 재시도까지 겹쳐 시간초과로 끝난다.
     모든 반경을 동시에 묻고, 먼저 찾은 결과를 쓰며, 최대 15초 기다린다. */
  return new Promise((resolve) => {
    let settled = false;
    let nullCount = 0;
    let errorCount = 0;
    const finish = (result) => { if (!settled) { settled = true; clearTimeout(timer); resolve(result); } };
    const timer = setTimeout(() => finish({ panoId: null, reason: 'timeout' }), waitMs || 15000);
    radii.forEach((radius) => {
      try {
        const client = new window.kakao.maps.RoadviewClient();
        client.getNearestPanoId(position, radius, (panoId) => {
          if (settled) return;
          if (panoId) finish({ panoId, reason: 'found', radius });
          else if (++nullCount + errorCount >= radii.length) {
            finish({ panoId: null, reason: errorCount ? 'error' : 'none' });
          }
        });
      } catch (e) {
        if (++errorCount + nullCount >= radii.length) finish({ panoId: null, reason: 'error' });
      }
    });
  });
}
/* panoId 조회를 직렬화하고 같은 좌표는 캐시한다.
   시간초과면 좌표를 도로 쪽으로 조금 옮겨(동서남북 약 80m) 다시 묻는다.
   기본 좌표가 건물·골목 안쪽이면 가장 가까운 촬영 지점을 못 찾을 수 있다. */
function lookupPanoId(lat, lon) {
  const key = lat.toFixed(4) + ',' + lon.toFixed(4);
  if (panoCache[key]) return Promise.resolve(panoCache[key]);
  const run = panoQueue.then(async () => {
    if (panoCache[key]) return panoCache[key];
    const offsets = [[0,0],[0.0007,0],[-0.0007,0],[0,0.0009],[0,-0.0009]];
    let result = { panoId: null, reason: 'timeout' };
    for (const [dLat, dLon] of offsets) {
      const position = new window.kakao.maps.LatLng(lat + dLat, lon + dLon);
      result = await findNearestPanoId(position, [50, 100, 200, 400], dLat === 0 && dLon === 0 ? 15000 : 6000);
      if (result.panoId) break;
      if (result.reason === 'none') continue;
      // 시간초과/오류면 잠시 쉬고 다음 좌표로 재시도
      await new Promise((r) => setTimeout(r, 800));
    }
    if (result.panoId) panoCache[key] = result;
    return result;
  });
  panoQueue = run.catch(() => {});
  return run;
}
function showRoadview(containerId, lat, lon) {
  const container = $(containerId);
  if (!container) return;
  const statusEl = ROADVIEW_STATUS[containerId] ? $(ROADVIEW_STATUS[containerId]) : null;
  const token = (roadviewTokens[containerId] = (roadviewTokens[containerId] || 0) + 1);
  if (!KAKAO_JS_KEY) {
    roadviewFallback(container, statusEl, '실사 풍경이 들어갈 자리예요. 카카오 로드뷰 연동 후 지금 모습이 보여요.');
    return;
  }
  if (statusEl) statusEl.textContent = '지금 거리 실사 풍경을 불러오는 중이에요…';
  // 화면 밖에 있는 로드뷰까지 한꺼번에 조회하면 큐가 막힌다.
  // 보이기 시작할 때 조회한다(비교 화면이 먼저 보이므로 우선순위가 된다).
  if ('IntersectionObserver' in window && container.getBoundingClientRect().top > window.innerHeight * 1.5) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); showRoadview(containerId, lat, lon); }
    }, { rootMargin: '300px' });
    io.observe(container);
    return;
  }
  loadKakaoSdk().then(async () => {
    if (roadviewTokens[containerId] !== token) return;
    const position = new window.kakao.maps.LatLng(lat, lon);
    const { panoId, reason } = await lookupPanoId(lat, lon);
    if (roadviewTokens[containerId] !== token) return;
    if (!panoId) {
      const messages = {
        none: '이 근처 400m 안에는 로드뷰 실사 풍경이 없어요. 지도로 보여드릴게요.',
        timeout: '로드뷰 실사 풍경 응답이 늦어 불러오지 못했어요. 지도로 보여드릴게요. (진단: 응답 시간초과, 접속 주소 ' + window.location.origin + ')',
        error: '로드뷰 실사 풍경을 불러오는 중 오류가 났어요. 지도로 보여드릴게요. (진단: 조회 오류)'
      };
      roadviewFallback(container, statusEl, messages[reason] || messages.error);
      return;
    }
    // 컨테이너를 먼저 보이게 하고 실제 크기가 잡힌 다음 프레임에 만든다.
    container.style.display = '';
    container.classList.add('has-roadview');
    if (container.parentElement) container.parentElement.classList.add('has-roadview');
    requestAnimationFrame(() => {
      if (roadviewTokens[containerId] !== token) return;
      try {
        const isNewInstance = !roadviewInstances[containerId];
        if (isNewInstance) {
          roadviewInstances[containerId] = new window.kakao.maps.Roadview(container);
        }
        const rv = roadviewInstances[containerId];
        // 실사가 실제로 떴는지 init 이벤트로 확인한다(init은 인스턴스당 한 번만 온다).
        // 안 뜨면 이유를 구분해 알린다.
        if (isNewInstance) {
          const initState = rv.__geuttaeInitState = { done: false };
          initState.timer = setTimeout(() => {
            if (initState.done || roadviewTokens[containerId] !== token) return;
            roadviewFallback(container, statusEl, '로드뷰 실사 풍경이 화면에 뜨지 않았어요. 지도로 보여드릴게요. (진단: 화면 초기화 시간초과)');
          }, 6000);
        }
        if (window.kakao.maps.event && !rv.__geuttaeInitBound) {
          rv.__geuttaeInitBound = true;
          window.kakao.maps.event.addListener(rv, 'init', () => {
            const st = rv.__geuttaeInitState;
            if (st) { st.done = true; clearTimeout(st.timer); }
            try { if (rv.relayout) rv.relayout(); } catch (e) {}
          });
        }
        rv.setPanoId(panoId, position);
        if (rv.relayout) rv.relayout();
        // 레이아웃이 확정된 뒤 한 번 더 크기를 맞춘다(미리보기 iframe 대응).
        setTimeout(() => { try { if (rv.relayout) rv.relayout(); } catch (e) {} }, 350);
        if (statusEl) statusEl.textContent = '지금 거리 실사 풍경이에요. 손가락으로 돌려 볼 수 있어요.';
        if (containerId === 'courseRoadview') $('sceneryLabel').textContent = '지금 실사 풍경';
      } catch (e) {
        roadviewFallback(container, statusEl, '실사 풍경을 불러오지 못했어요. 지도로 보여드릴게요. (진단: 화면 표시 오류)');
      }
    });
  }).catch((e) => {
    if (roadviewTokens[containerId] !== token) return;
    const why = e && e.message === 'sdk-timeout' ? 'SDK 응답 시간초과'
      : e && e.message === 'no-key' ? '키 없음' : 'SDK 불러오기 실패(도메인 등록 확인)';
    roadviewFallback(container, statusEl, '실사 풍경을 불러오지 못했어요. 지도로 보여드릴게요. (진단: ' + why + ')');
  });
}
window.addEventListener('resize', () => {
  Object.values(roadviewInstances).forEach((rv) => { try { if (rv.relayout) rv.relayout(); } catch (e) {} });
  Object.values(kakaoMapInstances).forEach((e) => { try { if (e.map.relayout) e.map.relayout(); } catch (err) {} });
});

/* ===== 추억 포인트 게임 ===== */
const GAME_KEY = 'geuttae-game-v1';
const GRADES = [[300,'동네 박사'],[150,'추억 수집가'],[50,'골목 탐험가'],[0,'동네 새내기']];
function todayStr(d=new Date()){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function loadGame(){
  let g={points:0,stamps:[],quiz:{date:'',placeDone:false,yearDone:false},diff:{date:'',found:[]},empathy:{date:'',count:0},memory:{date:'',count:0},attendance:{last:'',streak:0}};
  try{Object.assign(g,JSON.parse(localStorage.getItem(GAME_KEY)||'{}'));}catch(e){}
  return g;
}
const game=loadGame();
function saveGame(){try{localStorage.setItem(GAME_KEY,JSON.stringify(game));}catch(e){}}
function gradeOf(p){return GRADES.find(([min])=>p>=min)[1];}
function renderGame(){
  $('pointsValue').textContent=game.points+'점';
  $('gradeValue').textContent=gradeOf(game.points);
  $('streakValue').textContent=game.attendance.streak+'일 연속';
  const next=[...GRADES].reverse().find(([min])=>game.points<min);
  $('nextGradeHint').textContent=next?`다음 등급 '${next[1]}'까지 ${next[0]-game.points}점 남았어요.`:'가장 높은 등급이에요. 동네 박사님!';
  $('stampCount').textContent=`(${game.stamps.length}개 모았어요)`;
  $('stampEmpty').hidden=game.stamps.length>0;
  const ul=$('stampList');ul.innerHTML='';
  game.stamps.forEach(name=>{const li=document.createElement('li');li.textContent=name;ul.appendChild(li);});
}
let celebrateTimer=null;
function celebrate(msg){
  const el=$('celebrate');el.textContent=msg;el.hidden=false;
  clearTimeout(celebrateTimer);celebrateTimer=setTimeout(()=>{el.hidden=true;},2600);
}
function addPoints(n,msg){
  game.points+=n;saveGame();renderGame();
  celebrate(msg||`🎉 +${n}점! 지금 ${game.points}점`);
}
function addStamp(name){
  const short=String(name).split(',')[0].trim().slice(0,18);
  if(!short||game.stamps.includes(short))return false;
  game.stamps.push(short);saveGame();renderGame();return true;
}
/* 출석 */
(function attendance(){
  const today=todayStr();if(game.attendance.last===today)return;
  const y=new Date();y.setDate(y.getDate()-1);
  game.attendance.streak=(game.attendance.last===todayStr(y))?game.attendance.streak+1:1;
  game.attendance.last=today;saveGame();
  let bonus=(game.attendance.streak%7===0)?30:0;
  setTimeout(()=>addPoints(5+bonus,bonus?`🎉 ${game.attendance.streak}일 연속 출석! 보너스 포함 +${5+bonus}점`:`🎉 출석 +5점 · ${game.attendance.streak}일 연속`),600);
})();
/* 실제 옛 사진 — 서울기록원 서울사진아카이브, 이용유형 '제한없음' 확인(2026-12-27).
   사진마다 출처 표기를 함께 보여준다. 상업 이용금지 자료(교동초·중동고 등)는 넣지 않는다. */
const PHOTO_CREDIT='출처: 서울기록원 서울사진아카이브';
const OLD_PHOTOS={
 daehakro:{src:(window.GEUTTAE_PHOTOS&&window.GEUTTAE_PHOTOS.daehakro)||'./photos/daehakro-1985.jpg',caption:'1985년 동숭동 대학로 모습',credit:PHOTO_CREDIT+' · 동숭동 대학로 모습(1985-05-02)'},
 myeongdong:{src:(window.GEUTTAE_PHOTOS&&window.GEUTTAE_PHOTOS.myeongdong)||'./photos/myeongdong-1989.jpg',caption:'1989년 명동 거리',credit:PHOTO_CREDIT+' · 1989년 명동 거리 일원 전경(1989-07-20)'},
 seoulland:{src:(window.GEUTTAE_PHOTOS&&window.GEUTTAE_PHOTOS.seoulland)||'./photos/seoulland-1988.jpg',caption:'1988년 서울랜드 개장',credit:PHOTO_CREDIT+' · 과천 서울랜드 준공식(1988-05-10)'}
};
/* 장소 이름으로 옛 사진을 찾는다. 아직 사진이 없는 장소는 null. */
function oldPhotoForPlace(name){
  const n=String(name||'');
  if(/혜화|대학로|동숭동|마로니에/.test(n))return OLD_PHOTOS.daehakro;
  if(/명동/.test(n))return OLD_PHOTOS.myeongdong;
  if(/서울랜드|과천/.test(n))return OLD_PHOTOS.seoulland;
  return null;
}
/* 오늘의 그 장소 퀴즈 */
const QUIZZES=[
 {place:'대학로',hint:'연극 보고 마로니에 공원에서 약속 잡던 거리예요.',era:'1980',year:'1980년대',places:['대학로','신촌역 앞','왕십리역 앞'],years:['1970년대','1980년대','1990년대'],photo:'daehakro'},
 {place:'명동',hint:'주말이면 쇼핑하러, 음악다방 가러 몰려가던 번화가예요.',era:'1980',year:'1980년대',places:['명동','종로','신촌'],years:['1970년대','1980년대','1990년대'],photo:'myeongdong'},
 {place:'서울랜드',hint:'소풍날 버스 타고 가던 놀이공원, 마스코트가 반겨 줬어요.',era:'1980',year:'1980년대',places:['서울랜드','롯데월드','에버랜드'],years:['1970년대','1980년대','1990년대'],photo:'seoulland'},
 {place:'남대문시장',hint:'명절 장보기, 수입상가 구경하러 가던 시장이에요.',era:'1980',year:'1980년대',places:['남대문시장','동대문시장','광장시장'],years:['1970년대','1980년대','1990년대']},
 {place:'경복궁',hint:'수학여행 단체사진, 다들 여기서 한 장씩 찍었죠.',era:'1990',year:'1990년대',places:['덕수궁','경복궁','창덕궁'],years:['1980년대','1990년대','2000년대']},
 {place:'부산 남포동',hint:'영화 보고 씨앗호떡 줄 서던 거리예요.',era:'1990',year:'1990년대',places:['부산 남포동','대구 동성로','인천 차이나타운'],years:['1980년대','1990년대','2000년대']},
 {place:'을지로',hint:'인쇄소 골목, 명함·전단 맞추러 가던 곳이에요.',era:'1980',year:'1980년대',places:['종로','을지로','명동'],years:['1970년대','1980년대','1990년대']},
 {place:'연남동',hint:'철길 옆 동네, 지금은 카페 거리로 유명해요.',era:'1990',year:'1990년대',places:['연남동','성수동','망원동'],years:['1980년대','1990년대','2000년대']},
 {place:'신촌',hint:'독수리다방 앞에서 약속 잡던 대학가예요.',era:'1990',year:'1990년대',places:['신촌','홍대','건대입구'],years:['1980년대','1990년대','2000년대']},
 {place:'여의도광장',hint:'자전거·롤러스케이트 타러 가던 넓은 아스팔트 광장이에요.',era:'1980',year:'1980년대',places:['여의도광장','서울광장','광화문광장'],years:['1970년대','1980년대','1990년대']}
];
function renderQuiz(){
  const today=todayStr();
  if(game.quiz.date!==today){game.quiz={date:today,placeDone:false,yearDone:false};saveGame();}
  const idx=Math.floor(new Date(today+'T00:00:00').getTime()/86400000)%QUIZZES.length;
  const q=QUIZZES[idx];
  $('quizPhoto').dataset.era=q.era;
  $('quizHint').textContent='힌트: '+q.hint;
  const qp=q.photo?OLD_PHOTOS[q.photo]:null;
  const qimg=$('quizPhotoImg');
  if(qp){
    qimg.src=qp.src;qimg.alt=qp.caption;qimg.hidden=false;
    $('quizPhoto').classList.add('has-photo');
    $('quizPhotoLabel').textContent='실제 옛 사진';
    $('quizPhotoMark').hidden=true;
    $('quizPhotoCredit').textContent=qp.credit;
  }else{
    qimg.hidden=true;qimg.removeAttribute('src');
    $('quizPhoto').classList.remove('has-photo');
    $('quizPhotoLabel').textContent='실제 옛 사진이 들어갈 자리';
    $('quizPhotoMark').hidden=false;
    $('quizPhotoCredit').textContent='';
  }
  const po=$('placeOptions');po.innerHTML='';
  q.places.forEach(name=>{
    const b=document.createElement('button');b.type='button';b.textContent=name;
    if(game.quiz.placeDone){b.disabled=true;if(name===q.place)b.classList.add('correct');}
    b.addEventListener('click',()=>{
      game.quiz.placeDone=true;saveGame();
      [...po.children].forEach(x=>{x.disabled=true;if(x.textContent===q.place)x.classList.add('correct');});
      if(name===q.place){addStamp(q.place);addPoints(10,'🎉 정답! +10점 · 스탬프도 찍혔어요');$('quizStatus').textContent='맞혔어요! 이제 연도를 맞혀 보세요.';}
      else{b.classList.add('wrong');$('quizStatus').textContent=`아쉬워요. 정답은 ${q.place}예요. 연도는 맞혀 보세요.`;}
      $('yearQuiz').hidden=false;
    });
    po.appendChild(b);
  });
  const yo=$('yearOptions');yo.innerHTML='';
  q.years.forEach(y=>{
    const b=document.createElement('button');b.type='button';b.textContent=y;
    if(game.quiz.yearDone){b.disabled=true;if(y===q.year)b.classList.add('correct');}
    b.addEventListener('click',()=>{
      game.quiz.yearDone=true;saveGame();
      [...yo.children].forEach(x=>{x.disabled=true;if(x.textContent===q.year)x.classList.add('correct');});
      if(y===q.year){addPoints(10,'🎉 연도까지 정답! +10점');$('quizStatus').textContent='오늘 퀴즈 완료! 내일 새 장소가 나와요.';}
      else{b.classList.add('wrong');$('quizStatus').textContent=`아쉬워요. ${q.year} 모습이에요. 내일 또 만나요.`;}
    });
    yo.appendChild(b);
  });
  if(game.quiz.placeDone)$('yearQuiz').hidden=false;
  if(game.quiz.placeDone&&game.quiz.yearDone)$('quizStatus').textContent='오늘 퀴즈는 이미 풀었어요. 내일 새 장소가 나와요.';
}
/* 차이 찾기 */
function renderDiff(){
  const today=todayStr();
  if(game.diff.date!==today){game.diff={date:today,found:[]};saveGame();}
  document.querySelectorAll('[data-diff]').forEach(btn=>{
    const found=game.diff.found.includes(btn.dataset.diff);
    btn.classList.toggle('found',found);btn.textContent=found?'✓':'?';btn.disabled=found;
  });
  const n=game.diff.found.length;
  $('diffStatus').textContent=n>=3?'달라진 곳 3개를 다 찾았어요! 내일 또 나와요.':`달라진 곳 ${n} / 3개 찾았어요. 하나 찾을 때마다 5점!`;
}
document.querySelectorAll('[data-diff]').forEach(btn=>{
  btn.addEventListener('click',()=>{
    if(game.diff.found.includes(btn.dataset.diff))return;
    game.diff.found.push(btn.dataset.diff);saveGame();renderDiff();
    addPoints(5,game.diff.found.length>=3?'🎉 다 찾았어요! +5점':'🎉 찾았어요! +5점');
  });
});
/* 공감 */
function empathy(){
  const today=todayStr();
  if(game.empathy.date!==today){game.empathy={date:today,count:0};}
  if(game.empathy.count>=5){celebrate('공감은 하루 5번까지 점수가 올라요.');return;}
  game.empathy.count++;saveGame();addPoints(1,'💛 공감 +1점');
}

/* ===== 카카오맵 지도 =====
   OpenStreetMap 타일은 정책 차단(403)이 있어 카카오맵 SDK로 교체했다.
   SDK 로드 실패 시에도 403 타일 대신 안내 문구를 보여준다. */
function renderKakaoMap(container, lat, lon, level) {
  if (!container) return;
  const showFallback = () => {
    if (!kakaoMapInstances[container.id]) {
      container.innerHTML = '<p class="map-fallback">지도를 불러오지 못했어요.<br>카카오맵 도메인 등록을 확인해 주세요.</p>';
    }
  };
  loadKakaoSdk().then(() => {
    const center = new window.kakao.maps.LatLng(lat, lon);
    let entry = kakaoMapInstances[container.id];
    if (!entry) {
      container.innerHTML = '';
      const map = new window.kakao.maps.Map(container, { center, level });
      const marker = new window.kakao.maps.Marker({ position: center });
      marker.setMap(map);
      entry = kakaoMapInstances[container.id] = { map, marker };
    } else {
      entry.map.setLevel(level);
      entry.map.setCenter(center);
      entry.marker.setPosition(center);
    }
    if (entry.map.relayout) entry.map.relayout();
    entry.map.setCenter(center);
  }).catch(showFallback);
}

const walkSteps = [
  ['골목 입구', '여기서부터 학교까지 걸어갔지요.'],
  ['문방구 앞', '준비물 사러, 뽑기 하러 들르던 문방구예요.'],
  ['학교 가는 골목', '가방 메고 친구랑 떠들며 걷던 길이에요.'],
  ['분식집 모퉁이', '학교 끝나면 떡볶이 먹으러 몰려가던 곳이에요.'],
  ['학교 가는 길', '종소리가 들리면 뛰어가던 길이에요.'],
  ['우리 집 앞', '이렇게 변했지만, 추억은 남아있어요.']
];

function renderWalk() {
  const [label, memory] = walkSteps[state.step];
  els.walkStepLabel.textContent = label;
  els.walkMemory.textContent = memory;
  els.stepCount.textContent = `${state.step + 1} / ${walkSteps.length} 걸음`;
  els.walkScene.dataset.era = state.era;
  // 한 걸음마다 동쪽으로 약 60m 이동한 지도 중심을 보여준다.
  renderKakaoMap(els.walkMap, state.lat, state.lon + state.step * 0.0007, 2);
  // 지금 골목 실사 풍경(로드뷰). 옛 시대 색감은 지도 위에 입히므로 로드뷰는 '지금'에서만 띄운다.
  if (state.era === 'now') {
    $('walkRoadview').style.display = '';
    showRoadview('walkRoadview', state.lat, state.lon + state.step * 0.0007);
  } else {
    $('walkRoadview').style.display = 'none';
    $('walkRoadviewStatus').textContent = '옛 시대 모습은 색감으로 표현하고 있어요. 실사 풍경은 지금 모습이에요.';
  }
}

let userUploadedPhoto=false;
function renderPlace() {
  els.placeName.textContent = state.placeName;
  // 옛 실사가 있는 장소(혜화역·대학로 등)는 그때 모습을 바로 보여준다.
  const old=oldPhotoForPlace(state.placeName);
  const fig=$('oldPlacePhoto');
  if(old){
    $('oldPlaceImg').src=old.src;
    $('oldPlaceImg').alt=old.caption;
    $('oldPlaceCaption').textContent='그때 모습 · '+old.caption;
    $('oldPlaceCredit').textContent=old.credit;
    fig.hidden=false;
    if(!userUploadedPhoto){
      els.compareOld.style.backgroundImage=`url("${old.src}")`;
      els.compareOld.classList.add('has-photo');
      $('compareOldCredit').textContent='그때 사진: '+old.caption+' · '+old.credit;
    }
  }else{
    fig.hidden=true;
    if(!userUploadedPhoto){
      els.compareOld.style.backgroundImage='';
      els.compareOld.classList.remove('has-photo');
      $('compareOldCredit').textContent='';
    }
  }
  renderKakaoMap(els.map, state.lat, state.lon, state.level);
  renderKakaoMap($('compareMap'), state.lat, state.lon, state.level);
  els.compareNow.classList.add('has-map');
  showRoadview('placeRoadview', state.lat, state.lon);
  showRoadview('compareRoadview', state.lat, state.lon);
  renderWalk();
}

/* 장소 검색: 카카오 장소검색(키워드) + 주소검색. Nominatim(OSM) 대체. */
function kakaoSearch(q) {
  return loadKakaoSdk().then(() => new Promise((resolve, reject) => {
    const places = new window.kakao.maps.services.Places();
    const geocoder = new window.kakao.maps.services.Geocoder();
    const found = [];
    let pending = 2;
    const done = () => { if (--pending === 0) resolve(found); };
    places.keywordSearch(q, (data, status) => {
      if (status === window.kakao.maps.services.Status.OK) {
        data.slice(0, 5).forEach((d) => found.push({
          name: d.place_name + (d.road_address_name || d.address_name ? ' · ' + (d.road_address_name || d.address_name) : ''),
          lat: Number(d.y), lon: Number(d.x)
        }));
      }
      done();
    }, { size: 5 });
    geocoder.addressSearch(q, (data, status) => {
      if (status === window.kakao.maps.services.Status.OK) {
        data.slice(0, 3).forEach((d) => found.push({
          name: d.address_name, lat: Number(d.y), lon: Number(d.x)
        }));
      }
      done();
    });
    setTimeout(() => reject(new Error('search-timeout')), 10000);
  }));
}

async function searchPlace(query) {
  const q = query.trim();
  if (!q) return;
  els.searchStatus.textContent = '찾는 중이에요…';
  els.results.innerHTML = '';
  try {
    const raw = await kakaoSearch(q);
    const seen = new Set();
    const data = raw.filter((d) => {
      const key = d.lat.toFixed(5) + ',' + d.lon.toFixed(5);
      if (seen.has(key)) return false;
      seen.add(key); return true;
    }).slice(0, 6);
    if (!data.length) {
      els.searchStatus.textContent = '찾지 못했어요. 동네 이름이나 주소를 조금 바꿔 보세요.';
      return;
    }
    els.searchStatus.textContent = '아래에서 장소를 눌러 주세요.';
    data.forEach((item) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = item.name;
      btn.addEventListener('click', () => {
        state.lat = item.lat;
        state.lon = item.lon;
        state.placeName = item.name;
        state.step = 0;
        els.searchStatus.textContent = '지도를 보여드리고 있어요.';
        if(addStamp(item.name)) celebrate('📍 동네 스탬프가 찍혔어요!');
        renderPlace();
      });
      li.appendChild(btn);
      els.results.appendChild(li);
    });
  } catch (e) {
    els.searchStatus.textContent = '장소 검색을 불러오지 못했어요. 카카오맵 도메인 등록을 확인하고 다시 눌러 주세요.';
  }
}

els.searchForm.addEventListener('submit', (e) => { e.preventDefault(); searchPlace(els.searchInput.value); });
document.querySelectorAll('[data-query]').forEach((btn) => {
  btn.addEventListener('click', () => { els.searchInput.value = btn.dataset.query; searchPlace(btn.dataset.query); });
});
$('zoomIn').addEventListener('click', () => { state.level = Math.max(1, state.level - 1); renderPlace(); });
$('zoomOut').addEventListener('click', () => { state.level = Math.min(14, state.level + 1); renderPlace(); });

els.uploadBtn.addEventListener('click', () => els.photoInput.click());
els.photoInput.addEventListener('change', () => {
  const file = els.photoInput.files && els.photoInput.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  userUploadedPhoto=true;
  els.compareOld.style.backgroundImage = `url("${url}")`;
  els.compareOld.classList.add('has-photo');
  $('compareOldCredit').textContent='그때 사진: 내가 올린 사진';
  document.getElementById('compare').scrollIntoView({ behavior: 'smooth', block: 'center' });
});

/* 추억 카드: 옛 사진 + 장소 이름 + 한 줄 문구를 1080x1350 이미지로 그린다.
   지금 모습(로드뷰)은 캡처할 수 없어서 카드에는 '지금' 칸으로 장소 이름을 넣는다. */
function loadCardImage(src){
  return new Promise(resolve=>{
    if(!src){resolve(null);return;}
    const img=new Image();
    img.onload=()=>resolve(img);
    img.onerror=()=>resolve(null);
    img.src=src;
  });
}
function drawCover(ctx,img,x,y,w,h){
  const s=Math.max(w/img.naturalWidth,h/img.naturalHeight);
  const sw=w/s, sh=h/s;
  const sx=(img.naturalWidth-sw)/2, sy=(img.naturalHeight-sh)/2;
  ctx.drawImage(img,sx,sy,sw,sh,x,y,w,h);
}
async function buildShareCard(){
  const W=1080,H=1350;
  const c=document.createElement('canvas');
  c.width=W;c.height=H;
  const ctx=c.getContext('2d');
  const place=state.placeName||'우리 동네';
  const bg=getComputedStyle(els.compareOld).backgroundImage;
  const m=bg&&bg.match(/url\(["']?(.*?)["']?\)/);
  const oldImg=await loadCardImage(m?m[1]:null);

  ctx.fillStyle='#fbf6ec';
  ctx.fillRect(0,0,W,H);

  // 위: 그때 사진
  const photoH=760;
  if(oldImg){
    drawCover(ctx,oldImg,0,0,W,photoH);
  }else{
    ctx.fillStyle='#e7dcc8';
    ctx.fillRect(0,0,W,photoH);
    ctx.fillStyle='#6b5a44';
    ctx.font='bold 56px "Malgun Gothic", sans-serif';
    ctx.textAlign='center';
    ctx.fillText('그때 사진은 아직 없어요',W/2,photoH/2);
  }
  ctx.fillStyle='rgba(0,0,0,0.55)';
  ctx.fillRect(40,40,140,64);
  ctx.fillStyle='#fff';
  ctx.font='bold 40px "Malgun Gothic", sans-serif';
  ctx.textAlign='center';
  ctx.fillText('그때',110,86);

  // 아래: 지금 칸 + 문구
  ctx.fillStyle='#1f3b2d';
  ctx.fillRect(0,photoH,W,H-photoH);
  ctx.fillStyle='#fbf6ec';
  ctx.textAlign='left';
  ctx.font='bold 34px "Malgun Gothic", sans-serif';
  ctx.fillText('지금',60,photoH+90);
  ctx.font='bold 72px "Malgun Gothic", sans-serif';
  const shortPlace=place.length>14?place.slice(0,14)+'…':place;
  ctx.fillText(shortPlace,60,photoH+180);
  ctx.font='bold 52px "Malgun Gothic", sans-serif';
  ctx.fillStyle='#f5d27a';
  ctx.fillText('이렇게 변했지만, 추억은 남아있어요.',60,photoH+300);
  ctx.fillStyle='#ffffff';
  ctx.font='36px "Malgun Gothic", sans-serif';
  ctx.fillText('그때, 그동네 · 우리 동네 옛 모습 찾아보기',60,H-80);
  return c;
}
async function shareMemoryCard(){
  const status=$('shareStatus');
  if(!state.placeName){
    status.textContent='먼저 위에서 동네를 찾아 주세요.';
    return;
  }
  status.textContent='카드를 만드는 중이에요…';
  try{
    const canvas=await buildShareCard();
    const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
    if(!blob) throw new Error('blob');
    const file=new File([blob],'geuttae-card.png',{type:'image/png'});
    if(navigator.canShare&&navigator.canShare({files:[file]})){
      await navigator.share({files:[file],title:'그때, 그동네',text:state.placeName+' · 이렇게 변했지만, 추억은 남아있어요.'});
      status.textContent='카드를 보냈어요.';
    }else{
      const a=document.createElement('a');
      a.href=URL.createObjectURL(blob);
      a.download='geuttae-card.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      status.textContent='카드 이미지를 저장했어요. 카카오톡 등에서 이 사진을 보내 주세요.';
    }
  }catch(e){
    if(e&&e.name==='AbortError'){status.textContent='';return;}
    status.textContent='카드를 만들지 못했어요. 다시 한 번 눌러 주세요.';
  }
}
$('shareCardBtn').addEventListener('click',shareMemoryCard);

function updateCompare() {
  const v = Number(els.compareSlider.value);
  els.compareOld.style.clipPath = `inset(0 ${100 - v}% 0 0)`;
  els.compareLine.style.left = `${v}%`;
}
els.compareSlider.addEventListener('input', updateCompare);

document.querySelectorAll('[data-era]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('[data-era]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.era = btn.dataset.era;
    renderWalk();
  });
});
$('nextStep').addEventListener('click', () => { state.step = Math.min(walkSteps.length - 1, state.step + 1); renderWalk(); });
$('prevStep').addEventListener('click', () => { state.step = Math.max(0, state.step - 1); renderWalk(); });
let touchX = null;
els.walkScene.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
els.walkScene.addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (dx < -40) $('nextStep').click();
  if (dx > 40) $('prevStep').click();
  touchX = null;
}, { passive: true });

els.fontBtn.addEventListener('click', () => {
  const large = document.body.classList.toggle('large');
  els.fontBtn.setAttribute('aria-pressed', String(large));
  els.fontBtn.textContent = large ? '글씨 보통' : '글씨 크게';
  renderPlace();
});

function loadMemories() {
  try { return JSON.parse(localStorage.getItem('geuttae-memories') || '[]'); } catch (e) { return []; }
}
const SEED_MEMORIES = ['학교 앞 분식집 떡볶이 500원이던 시절이 그립네요.', '명동에서 약속 잡고 음악다방 가던 주말이 생각나요.'];
function renderMemories() {
  els.memoryList.innerHTML = '';
  [...loadMemories().slice().reverse(), ...SEED_MEMORIES].forEach((text) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = text;
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'empathy-btn'; btn.textContent = '💛 공감';
    btn.addEventListener('click', empathy);
    li.append(span, btn);
    els.memoryList.appendChild(li);
  });
}
els.memoryForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = els.memoryInput.value.trim();
  if (!text) return;
  const list = loadMemories();
  list.push(text);
  try { localStorage.setItem('geuttae-memories', JSON.stringify(list)); } catch (err) {}
  els.memoryInput.value = '';
  renderMemories();
  const today = todayStr();
  if (game.memory.date !== today) game.memory = { date: today, count: 0 };
  if (game.memory.count < 3) { game.memory.count++; saveGame(); addPoints(5, '✏️ 추억 한 줄 +5점'); }
  else celebrate('추억은 남겼어요. 점수는 하루 3줄까지 올라요.');
});

updateCompare();
/* 카카오 JS SDK 도메인 등록용: 현재 접속 주소(origin)를 그대로 보여준다. */
(function(){const el=$('originDiag');if(el)el.textContent='카카오 도메인 등록용 주소: '+(window.location.origin||'(확인 불가)');})();
renderMemories();
renderGame();
renderQuiz();
renderDiff();
renderPlace();

/* ===== 아침산책 — 그때 그 길 따라 걷기 =====
   코스 추가는 COURSES 배열에 항목을 더하면 된다.
   지점 좌표는 공개 자료 기준 대략 위치다. 출시 전 공식 코스 자료로 교체할 것.
   실사 풍경: config.js KAKAO_JS_KEY 주입 시 카카오 로드뷰가 sceneryBox 자리에 뜬다.
   카카오 개발자 콘솔에 앱 도메인 등록이 필요하고, 미등록/키 없음이면 안내 문구로 대체된다.
   토스 앱 안 위치(GPS) 권한 사용 가능 여부는 앱인토스 출시 심사 기준 확인이 필요하다. */
const COURSES=[
 {id:'olle1',name:'제주올레길 1코스',desc:'시흥리에서 광치기해변까지 · 약 15km',points:[
   {name:'시흥초등학교 (시작)',lat:33.4615,lon:126.8960,desc:'1코스가 시작되는 마을이에요.'},
   {name:'말미오름',lat:33.4680,lon:126.8850,desc:'오름 위에서 바다가 한눈에 보여요.'},
   {name:'종달리 마을',lat:33.4930,lon:126.9020,desc:'옛 소금밭이 있던 마을이에요.'},
   {name:'성산일출봉',lat:33.4620,lon:126.9360,desc:'해 뜨는 모습을 보러 새벽에 오르던 곳이에요.',quiz:true},
   {name:'광치기해변 (도착)',lat:33.4520,lon:126.9220,desc:'성산일출봉이 보이는 검은 모래 해변이에요.'}]},
 {id:'olle2',name:'제주올레길 2코스',desc:'광치기해변에서 온평포구까지 · 약 15km',points:[
   {name:'광치기해변 (시작)',lat:33.4520,lon:126.9220,desc:'2코스가 시작되는 해변이에요.'},
   {name:'식산봉',lat:33.4460,lon:126.9050,desc:'바다 옆 작은 오름이에요.'},
   {name:'대수산봉',lat:33.4350,lon:126.8850,desc:'정상에서 성산일출봉이 보여요.',quiz:true},
   {name:'혼인지',lat:33.4240,lon:126.8780,desc:'제주 신화가 깃든 연못이에요.'},
   {name:'온평포구 (도착)',lat:33.4130,lon:126.8650,desc:'작은 포구 마을에서 코스가 끝나요.'}]}
];
const COURSE_KEY='geuttae-course-v1';
function loadCourse(){let c={courseId:'olle1',step:{},stamps:{},lastStampDate:''};try{Object.assign(c,JSON.parse(localStorage.getItem(COURSE_KEY)||'{}'));}catch(e){}return c;}
const courseState=loadCourse();
function saveCourse(){try{localStorage.setItem(COURSE_KEY,JSON.stringify(courseState));}catch(e){}}
function currentCourse(){return COURSES.find(c=>c.id===courseState.courseId)||COURSES[0];}
function courseStep(){return Math.min(courseState.step[courseState.courseId]||0,currentCourse().points.length-1);}
function renderCourse(){
  const list=$('courseList');list.innerHTML='';
  COURSES.forEach(c=>{
    const b=document.createElement('button');b.type='button';
    b.textContent=`${c.name} — ${c.desc}${courseState.stamps[c.id]?' · 도장 완료 ✓':''}`;
    b.classList.toggle('active',c.id===courseState.courseId);
    b.addEventListener('click',()=>{courseState.courseId=c.id;saveCourse();renderCourse();});
    list.appendChild(b);
  });
  const course=currentCourse(),idx=courseStep(),pt=course.points[idx];
  renderKakaoMap($('courseMap'),pt.lat,pt.lon,6);
  $('sceneryName').textContent=pt.name;
  $('sceneryDesc').textContent=pt.desc;
  showRoadview('courseRoadview',pt.lat,pt.lon);
  $('courseQuiz').hidden=!pt.quiz;
  const done=idx>=course.points.length-1;
  $('courseProgress').textContent=done?`${course.name} 도착! ${courseState.stamps[course.id]?'도장이 찍혀 있어요.':'구간을 마쳤어요.'}`:`${course.name} · ${idx+1} / ${course.points.length} 지점 — ${pt.name}`;
  $('courseNext').textContent=done?'처음부터 다시 걷기':'한 걸음 앞으로 →';
  const ul=$('courseStamps');ul.innerHTML='';
  Object.keys(courseState.stamps).forEach(id=>{
    const c=COURSES.find(x=>x.id===id);if(!c)return;
    const li=document.createElement('li');li.textContent=c.name.replace('제주올레길 ','올레 ')+' 완주';ul.appendChild(li);
  });
}
function advanceCourse(){
  const course=currentCourse(),idx=courseStep();
  if(idx>=course.points.length-1){courseState.step[course.id]=0;saveCourse();renderCourse();return;}
  courseState.step[course.id]=idx+1;saveCourse();renderCourse();
  if(idx+1>=course.points.length-1){
    const today=todayStr();
    if(courseState.stamps[course.id]){celebrate('🎉 도착! 이미 도장이 찍힌 코스예요.');}
    else if(courseState.lastStampDate===today){courseState.stamps[course.id]=today;saveCourse();renderCourse();celebrate('🎉 도착! 도장은 하루 한 구간까지 점수가 올라요.');}
    else{courseState.stamps[course.id]=today;courseState.lastStampDate=today;saveCourse();renderCourse();addPoints(30,'🎉 구간 완주! 도장 + 추억 포인트 30점');}
  }
}
$('courseNext').addEventListener('click',advanceCourse);
$('courseQuizBtn').addEventListener('click',()=>{document.getElementById('quizTitle').scrollIntoView({behavior:'smooth'});});
/* 실제 걷기 GPS: 사용자가 버튼을 눌렀을 때만 위치 권한 요청 */
let gpsWatchId=null,gpsLast=null,gpsMeters=0;
function haversine(a,b){const R=6371000,dLat=(b.lat-a.lat)*Math.PI/180,dLon=(b.lon-a.lon)*Math.PI/180;const s=Math.sin(dLat/2)**2+Math.cos(a.lat*Math.PI/180)*Math.cos(b.lat*Math.PI/180)*Math.sin(dLon/2)**2;return 2*R*Math.asin(Math.sqrt(s));}
$('gpsBtn').addEventListener('click',()=>{
  if(gpsWatchId!==null){navigator.geolocation.clearWatch(gpsWatchId);gpsWatchId=null;gpsLast=null;$('gpsBtn').textContent='실제로 걸으면서 하기 (위치 켜기)';$('gpsStatus').textContent='위치를 껐어요. 버튼으로 한 걸음씩 가도 돼요.';return;}
  if(!('geolocation' in navigator)){$('gpsStatus').textContent='이 기기에서는 위치를 쓸 수 없어요. 버튼으로 한 걸음씩 가 주세요.';return;}
  $('gpsStatus').textContent='위치를 확인하는 중이에요…';
  gpsWatchId=navigator.geolocation.watchPosition(pos=>{
    const cur={lat:pos.coords.latitude,lon:pos.coords.longitude};
    if(gpsLast){const d=haversine(gpsLast,cur);if(d>3&&d<200)gpsMeters+=d;}
    gpsLast=cur;
    $('gpsBtn').textContent='위치 끄기';
    $('gpsStatus').textContent=`실제로 걸은 거리 약 ${Math.round(gpsMeters)}m · 500m 걸을 때마다 캐릭터가 한 지점 앞으로 가요.`;
    while(gpsMeters>=500){gpsMeters-=500;advanceCourse();}
  },()=>{
    gpsWatchId=null;
    $('gpsStatus').textContent='위치를 켜지 못했어요. 괜찮아요, 버튼으로 한 걸음씩 가면 돼요.';
  },{enableHighAccuracy:true,maximumAge:5000,timeout:20000});
});
renderCourse();
