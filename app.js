'use strict';

const state = {
  lat: 37.5826, // 혜화동 부근 기본값
  lon: 127.0019,
  zoom: 16,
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
const roadviewInstances = {};   // containerId -> kakao.maps.Roadview
const roadviewTokens = {};      // containerId -> 최신 요청 번호(늦게 온 응답 무시)
let roadviewClient = null;

function loadKakaoSdk() {
  if (!KAKAO_JS_KEY) return Promise.reject(new Error('no-key'));
  if (window.kakao && window.kakao.maps && window.kakao.maps.Roadview) return Promise.resolve();
  if (kakaoSdkPromise) return kakaoSdkPromise;
  kakaoSdkPromise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('sdk-timeout')), 8000);
    const script = document.createElement('script');
    script.src = 'https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&appkey=' + encodeURIComponent(KAKAO_JS_KEY);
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
  walkRoadview: 'walkRoadviewStatus',
  courseRoadview: 'courseRoadviewStatus'
};
function roadviewFallback(container, statusEl, message) {
  container.classList.remove('has-roadview');
  if (container.parentElement) container.parentElement.classList.remove('has-roadview');
  // 이전 로드뷰 화면이 남아 있으면 숨기고 안내 문구를 다시 보여준다.
  container.querySelectorAll(':scope > div').forEach((d) => { d.style.display = 'none'; });
  if (container.id === 'courseRoadview') $('sceneryLabel').textContent = '실사 풍경이 들어갈 자리';
  if (statusEl) statusEl.textContent = message;
}

/* containerId 자리에 (lat, lon)에서 가장 가까운 로드뷰 실사 풍경을 띄운다. */
function showRoadview(containerId, lat, lon) {
  const container = $(containerId);
  if (!container) return;
  const statusEl = ROADVIEW_STATUS[containerId] ? $(ROADVIEW_STATUS[containerId]) : null;
  const token = (roadviewTokens[containerId] = (roadviewTokens[containerId] || 0) + 1);
  if (!KAKAO_JS_KEY) {
    roadviewFallback(container, statusEl, '실사 풍경이 들어갈 자리예요. 카카오 로드뷰 연동 후 지금 모습이 보여요.');
    return;
  }
  if (statusEl) statusEl.textContent = '실사 풍경을 불러오는 중이에요…';
  loadKakaoSdk().then(() => {
    if (roadviewTokens[containerId] !== token) return;
    const position = new window.kakao.maps.LatLng(lat, lon);
    if (!roadviewClient) roadviewClient = new window.kakao.maps.RoadviewClient();
    roadviewClient.getNearestPanoId(position, 100, (panoId) => {
      if (roadviewTokens[containerId] !== token) return;
      if (!panoId) {
        roadviewFallback(container, statusEl, '이 근처에는 아직 로드뷰 실사 풍경이 없어요. 지도로 보여드릴게요.');
        return;
      }
      try {
        if (!roadviewInstances[containerId]) {
          roadviewInstances[containerId] = new window.kakao.maps.Roadview(container);
        }
        const rv = roadviewInstances[containerId];
        rv.setPanoId(panoId, position);
        if (rv.relayout) rv.relayout();
        container.querySelectorAll(':scope > div').forEach((d) => { d.style.display = ''; });
        container.classList.add('has-roadview');
        if (container.parentElement) container.parentElement.classList.add('has-roadview');
        if (statusEl) statusEl.textContent = '지금 거리 실사 풍경이에요. 손가락으로 돌려 볼 수 있어요.';
        if (containerId === 'courseRoadview') $('sceneryLabel').textContent = '지금 실사 풍경';
      } catch (e) {
        roadviewFallback(container, statusEl, '실사 풍경을 불러오지 못했어요. 지도로 보여드릴게요.');
      }
    });
  }).catch(() => {
    if (roadviewTokens[containerId] !== token) return;
    roadviewFallback(container, statusEl, '실사 풍경을 불러오지 못했어요. 도메인 등록을 확인해 주세요. 지도로 보여드릴게요.');
  });
}
window.addEventListener('resize', () => {
  Object.values(roadviewInstances).forEach((rv) => { try { if (rv.relayout) rv.relayout(); } catch (e) {} });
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
 geumho:{src:(window.GEUTTAE_PHOTOS&&window.GEUTTAE_PHOTOS.geumho)||'./photos/school-geumho-1960.jpg',caption:'1960년 금호국민학교 졸업식',credit:PHOTO_CREDIT+' · 1960년 금호국민학교 졸업식(1960-03-05)'},
 jeongok:{src:(window.GEUTTAE_PHOTOS&&window.GEUTTAE_PHOTOS.jeongok)||'./photos/school-jeongok-1962.jpg',caption:'신축 전곡국민학교 전경',credit:PHOTO_CREDIT+' · 신축 전곡국민학교 전경(1962-05-12)'},
 bogwang:{src:(window.GEUTTAE_PHOTOS&&window.GEUTTAE_PHOTOS.bogwang)||'./photos/school-bogwang-1962.jpg',caption:'보광국민학교 개교식',credit:PHOTO_CREDIT+' · 보광국민학교 개교식(1962-06-22)'}
};
/* 장소 이름으로 옛 사진을 찾는다. 아직 사진이 없는 장소는 null. */
function oldPhotoForPlace(name){
  const n=String(name||'');
  if(/혜화|대학로|동숭동|마로니에/.test(n))return OLD_PHOTOS.daehakro;
  if(/금호/.test(n))return OLD_PHOTOS.geumho;
  if(/전곡/.test(n))return OLD_PHOTOS.jeongok;
  if(/보광/.test(n))return OLD_PHOTOS.bogwang;
  return null;
}
/* 오늘의 그 장소 퀴즈 */
const QUIZZES=[
 {place:'대학로',hint:'연극 보러 가던 거리, 혜화역 앞 큰길이에요.',era:'1980',year:'1980년대',places:['대학로','신촌역 앞','왕십리역 앞'],years:['1970년대','1980년대','1990년대'],photo:'daehakro'},
 {place:'금호국민학교',hint:'운동장에 전교생이 모여 졸업식을 하던 그때 그 국민학교예요.',era:'1960',year:'1960년대',places:['금호국민학교','보광국민학교','전곡국민학교'],years:['1950년대','1960년대','1970년대'],photo:'geumho'},
 {place:'전곡국민학교',hint:'새로 지은 교사 앞에 흙 운동장이 넓게 펼쳐져 있어요.',era:'1960',year:'1960년대',places:['보광국민학교','전곡국민학교','금호국민학교'],years:['1950년대','1960년대','1970년대'],photo:'jeongok'},
 {place:'보광국민학교',hint:'이태원에 새 학교가 문을 열던 날, 아이들이 운동장에 모였어요.',era:'1960',year:'1960년대',places:['전곡국민학교','금호국민학교','보광국민학교'],years:['1950년대','1960년대','1970년대'],photo:'bogwang'},
 {place:'남대문시장',hint:'명절이면 장 보러 온 사람들로 발 디딜 틈이 없었어요.',era:'1970',year:'1970년대',places:['남대문시장','동대문시장','광장시장'],years:['1970년대','1980년대','1990년대']},
 {place:'경복궁',hint:'수학여행 사진마다 빠지지 않던 궁궐 앞이에요.',era:'1990',year:'1990년대',places:['덕수궁','경복궁','창덕궁'],years:['1970년대','1980년대','1990년대']},
 {place:'부산 남포동',hint:'영화제 거리, 씨앗호떡 줄이 길게 늘어서던 곳이에요.',era:'1990',year:'1990년대',places:['부산 남포동','대구 동성로','인천 차이나타운'],years:['1980년대','1990년대','2000년대']},
 {place:'을지로',hint:'인쇄소 골목, 종이 냄새와 기계 소리가 가득했어요.',era:'1980',year:'1980년대',places:['종로','을지로','명동'],years:['1970년대','1980년대','1990년대']},
 {place:'연남동',hint:'철길 옆 골목, 지금은 카페 거리로 유명해요.',era:'1990',year:'1990년대',places:['연남동','성수동','망원동'],years:['1980년대','1990년대','2000년대']},
 {place:'청계천',hint:'복개도로 아래 숨어 있던 물길이 다시 드러난 곳이에요.',era:'1970',year:'1970년대',places:['한강','청계천','중랑천'],years:['1970년대','1980년대','1990년대']}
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

function tileXY(lat, lon, zoom) {
  const n = 2 ** zoom;
  const x = ((lon + 180) / 360) * n;
  const latRad = lat * Math.PI / 180;
  const y = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n;
  return { x, y };
}

function renderTiles(container, lat, lon, zoom) {
  const width = container.clientWidth || 360;
  const height = container.clientHeight || 340;
  const center = tileXY(lat, lon, zoom);
  const tilesX = Math.ceil(width / 256) + 2;
  const tilesY = Math.ceil(height / 256) + 2;
  const startX = Math.floor(center.x - tilesX / 2);
  const startY = Math.floor(center.y - tilesY / 2);
  const offsetX = width / 2 - (center.x - startX) * 256;
  const offsetY = height / 2 - (center.y - startY) * 256;
  const max = 2 ** zoom;
  container.innerHTML = '';
  for (let ty = 0; ty < tilesY; ty++) {
    for (let tx = 0; tx < tilesX; tx++) {
      const tileX = ((startX + tx) % max + max) % max;
      const tileY = startY + ty;
      if (tileY < 0 || tileY >= max) continue;
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.src = `https://tile.openstreetmap.org/${zoom}/${tileX}/${tileY}.png`;
      img.style.left = `${offsetX + tx * 256}px`;
      img.style.top = `${offsetY + ty * 256}px`;
      container.appendChild(img);
    }
  }
}

function centerTileUrl(lat, lon, zoom) {
  const t = tileXY(lat, lon, zoom);
  return `https://tile.openstreetmap.org/${zoom}/${Math.floor(t.x)}/${Math.floor(t.y)}.png`;
}

const walkSteps = [
  ['골목 입구', '여기서부터 학교까지 걸어갔지요.'],
  ['문방구 앞', '여기 문방구 있었지. 연필 한 자루 사던 곳이에요.'],
  ['빨래 널린 골목', '이 골목으로 학교 갔지요.'],
  ['시장 모퉁이', '장날이면 사람들로 북적였어요.'],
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
  renderTiles(els.walkMap, state.lat, state.lon + state.step * 0.0007, Math.max(state.zoom, 17));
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
  renderTiles(els.map, state.lat, state.lon, state.zoom);
  els.compareNow.style.backgroundImage = `url("${centerTileUrl(state.lat, state.lon, state.zoom)}")`;
  els.compareNow.classList.add('has-map');
  showRoadview('placeRoadview', state.lat, state.lon);
  showRoadview('compareRoadview', state.lat, state.lon);
  renderWalk();
}

async function searchPlace(query) {
  const q = query.trim();
  if (!q) return;
  els.searchStatus.textContent = '찾는 중이에요…';
  els.results.innerHTML = '';
  try {
    const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=ko&countrycodes=kr&q=' + encodeURIComponent(q);
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('search failed');
    const data = await res.json();
    if (!data.length) {
      els.searchStatus.textContent = '찾지 못했어요. 동네 이름이나 주소를 조금 바꿔 보세요.';
      return;
    }
    els.searchStatus.textContent = '아래에서 장소를 눌러 주세요.';
    data.forEach((item) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = item.display_name;
      btn.addEventListener('click', () => {
        state.lat = Number(item.lat);
        state.lon = Number(item.lon);
        state.placeName = item.display_name;
        state.step = 0;
        els.searchStatus.textContent = '지도를 보여드리고 있어요.';
        if(addStamp(item.display_name)) celebrate('📍 동네 스탬프가 찍혔어요!');
        renderPlace();
      });
      li.appendChild(btn);
      els.results.appendChild(li);
    });
  } catch (e) {
    els.searchStatus.textContent = '인터넷 연결을 확인하고 다시 눌러 주세요.';
  }
}

els.searchForm.addEventListener('submit', (e) => { e.preventDefault(); searchPlace(els.searchInput.value); });
document.querySelectorAll('[data-query]').forEach((btn) => {
  btn.addEventListener('click', () => { els.searchInput.value = btn.dataset.query; searchPlace(btn.dataset.query); });
});
$('zoomIn').addEventListener('click', () => { state.zoom = Math.min(19, state.zoom + 1); renderPlace(); });
$('zoomOut').addEventListener('click', () => { state.zoom = Math.max(12, state.zoom - 1); renderPlace(); });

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
const SEED_MEMORIES = ['여기 문방구에서 연필 한 자루 샀어요.', '학교 끝나면 분식집 떡볶이가 최고였지요.'];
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

window.addEventListener('resize', renderPlace);
updateCompare();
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
  renderTiles($('courseMap'),pt.lat,pt.lon,14);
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
window.addEventListener('resize',renderCourse);
