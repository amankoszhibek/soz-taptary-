let activeCrew;

function closeCrew(){
  if(activeCrew)clearInterval(activeCrew.timer);
  activeCrew=null;
}

function crewQuestions(mode){
  const topic=BY[mode];
  const picked=topic?missionQuestions(topic):
    mode==='exam'?shuffle(CLASSES.flatMap(item=>shuffle(ALL_SRC.filter(src=>srcCls(src)===item.id)).slice(0,EXAM_PER_TOPIC))).map(build):
      shuffle(CLASSES.flatMap(item=>missionQuestions(item).slice(0,2)));
  return {
    title:topic?topic.name:mode==='exam'?'Сынып емтиханы':'Аралас ғарыш миссиясы',
    questions:picked.map(q=>({
      prompt:q.prompt,sentence:(q.sentence||'').replace(/<mark>/g,'«').replace(/<\/mark>/g,'»').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&'),
      options:q.opts.map(o=>o.t),correct:q.opts.findIndex(o=>o.ok),why:q.why
    }))
  };
}

async function crewRequest(crew,action,body){
  const url='/api/rooms'+(crew.code?'/'+crew.code:'')+(action?'/'+action:'');
  const headers={};
  if(crew.token)headers.Authorization='Bearer '+crew.token;
  if(body)headers['Content-Type']='application/json';
  const response=await fetch(url,{headers,method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Object.assign(new Error('Crew request failed'),{status:response.status});
  return response.json();
}

function crewSession(code,newToken){
  const key='soz-crew-'+code;
  try{
    if(newToken)sessionStorage.setItem(key,newToken);
    return sessionStorage.getItem(key);
  }catch{return newToken;}
}

function openCrew(code){
  closeCrew();
  const view=$('#v-crew');
  const crew={code,token:code?crewSession(code):null,view};
  activeCrew=crew;
  if(code){
    view.innerHTML='<h2 class="sec-title">Сынып миссиясы</h2><p role="status">Бөлме ашылып жатыр…</p>';
    refreshCrew(crew);
    crew.timer=setInterval(()=>refreshCrew(crew),1500);
    return;
  }
  view.innerHTML='<h2 class="sec-title">Сынып миссиясы</h2><div class="card crew-card">'+
    '<form id="crew-create"><label>Тапсырма<select name="mode"><option value="mixed">Аралас миссия · 20 сұрақ</option><option value="exam">Емтихан · 40 сұрақ</option>'+
    CLASSES.map(topic=>'<option value="'+topic.id+'">'+esc(topic.name)+' · '+MISSION_LENGTH+' сұрақ</option>').join('')+
    '</select></label><button class="btn">Мұғалім · бөлме ашу</button></form>'+
    '<form id="crew-code"><label>Бөлме коды<input name="code" required maxlength="6" pattern="[A-Fa-f0-9]{6}" autocomplete="off"></label><button class="btn alt">Бөлмеге кіру</button></form>'+
    '<p role="status"></p></div>';
  $('#crew-code').onsubmit=event=>{
    event.preventDefault();
    go('crew-'+new FormData(event.currentTarget).get('code').toUpperCase());
  };
  $('#crew-create').onsubmit=async event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const button=form.querySelector('button');
    button.disabled=true;
    try{
      const data=await crewRequest(crew,'',crewQuestions(new FormData(form).get('mode')));
      if(activeCrew!==crew)return;
      crewSession(data.code,data.token);
      go('crew-'+data.code);
    }catch{
      view.querySelector('[role=status]').textContent='Бөлме ашылмады. Render сілтемесін қолданып, қайта көр.';
    }finally{button.disabled=false}
  };
}

function crewInvite(code){
  const url=new URL(location.href);
  url.hash='crew-'+code;
  let qr='';
  if(typeof qrcode==='function'){
    const image=qrcode(0,'M');
    image.addData(url.href);
    image.make();
    qr=image.createImgTag(4,16,'Бөлмеге кіру QR коды');
  }
  return '<div class="crew-qr">'+qr+'<p>Бөлме коды <b>'+code+'</b></p><a href="'+esc(url.href).replace(/"/g,'&quot;')+'">'+esc(url.href)+'</a></div>';
}

function renderCrew(crew,state){
  const {view,code}=crew;
  let content='';
  if(!state.host&&!state.player&&state.phase!=='done'){
    content='<form id="crew-join"><label>Сыныпта көрінетін атың<input name="name" maxlength="30" required autocomplete="off"></label><button class="btn">Қосылу</button></form>';
  }else if(state.phase==='lobby'){
    content=state.host?crewInvite(code)+'<button class="btn" data-action="start" '+(state.players.length?'':'disabled')+'>Сайысты бастау</button>':'<p>Сен · '+esc(state.player)+'. Мұғалімнің бастауын күт.</p>';
    content+='<p>Экипаж · '+state.players.length+' оқушы</p><ul class="mission-knowledge">'+state.players.map(name=>'<li>'+esc(name)+'</li>').join('')+'</ul>';
  }else if(state.phase==='done'){
    content='<h3>Миссия аяқталды</h3><p>Ортақ нәтиже · '+state.correct+' / '+state.answered+' дұрыс жауап</p><a class="btn alt" href="#crew">Сынып миссиясына оралу</a>';
  }else{
    const q=state.question;
    const reveal=state.phase==='reveal';
    content='<p><b>'+ (state.index+1)+' / '+state.count+'</b> · '+esc(q.prompt)+'</p>'+
      (q.sentence?'<p class="sentence">'+esc(q.sentence)+'</p>':'')+'<div class="mission-options">'+q.options.map((option,index)=>
        '<button type="button" class="btn alt'+(reveal&&index===q.correct?' mission-right':'')+'" data-option="'+index+'"'+
        (reveal||state.host||state.selected!==undefined?' disabled':'')+'>'+esc(option)+(reveal?' · '+q.counts[index]+' дауыс':'')+'</button>').join('')+'</div>'+
      '<p>Жауап берді · '+state.votes+' / '+state.players.length+'</p>'+
      (reveal?'<p>'+esc(q.why)+'</p>':state.selected!==undefined?'<p>Жауабың қабылданды.</p>':'')+
      (state.host?'<button class="btn" data-action="'+(reveal?'next':'reveal')+'">'+
        (reveal?(state.index+1===state.count?'Нәтижені көрсету':'Келесі сұрақ'):'Жауаптарды ашу')+'</button>':'');
  }
  view.innerHTML='<h2 class="sec-title">'+esc(state.title)+'</h2><div class="card crew-card">'+
    (state.host&&document.fullscreenEnabled?'<button type="button" class="btn alt" id="crew-board">'+(document.fullscreenElement===view?'Толық экраннан шығу':'Тақтада толық экран')+'</button>':'')+
    content+'<p role="status"></p></div>';
  const board=$('#crew-board');
  if(board)board.onclick=async ()=>{
    try{
      if(document.fullscreenElement===view)await document.exitFullscreen();
      else await view.requestFullscreen();
      if(board.isConnected)board.textContent=document.fullscreenElement===view?'Толық экраннан шығу':'Тақтада толық экран';
    }catch{if(board.isConnected)board.textContent='Толық экран қолжетімсіз'}
  };
  const join=$('#crew-join');
  if(join)join.onsubmit=event=>{
    event.preventDefault();
    submitCrew(crew,join.querySelector('button'),'join',{name:new FormData(join).get('name')});
  };
  view.querySelectorAll('[data-action]').forEach(button=>button.onclick=()=>submitCrew(crew,button,'control',{action:button.dataset.action}));
  view.querySelectorAll('[data-option]').forEach(button=>button.onclick=()=>submitCrew(crew,button,'answer',{index:state.index,option:Number(button.dataset.option)}));
}

async function submitCrew(crew,button,action,body){
  if(crew.pending)return;
  crew.pending=true;
  button.disabled=true;
  try{
    const data=await crewRequest(crew,action,body);
    if(data.token){
      crew.token=data.token;
      crewSession(crew.code,data.token);
    }
  }catch{
    if(activeCrew===crew)crew.view.querySelector('[role=status]').textContent=action==='join'?'Бұл ат бос емес немесе бөлме жабық. Басқа атпен көр.':'Әрекет қабылданбады. Қайта көр.';
  }finally{
    button.disabled=false;
    crew.pending=false;
  }
  await refreshCrew(crew);
}

async function refreshCrew(crew){
  if(crew!==activeCrew||crew.loading||crew.pending)return;
  crew.loading=true;
  try{
    const state=await crewRequest(crew,'');
    if(crew!==activeCrew||crew.pending)return;
    const signature=JSON.stringify(!state.host&&!state.player&&state.phase!=='done'?{title:state.title,join:true}:state);
    if(crew.signature!==signature){
      renderCrew(crew,state);
      crew.signature=signature;
    }
  }catch(error){
    if(crew!==activeCrew)return;
    if(error.status===404){
      clearInterval(crew.timer);
      crew.view.innerHTML='<h2 class="sec-title">Бөлме табылмады</h2><a class="btn" href="#crew">Сынып миссиясына оралу</a>';
    }else{
      crew.view.querySelector('[role=status]').textContent='Байланыс үзіліп қалды. Қайта қосылып жатыр…';
      crew.signature=null;
    }
  }finally{crew.loading=false}
}
