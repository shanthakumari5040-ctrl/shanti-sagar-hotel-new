const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {DatabaseSync}=require('node:sqlite');
const PORT=process.env.PORT||3000,DATA=process.env.DATA_DIR||path.join(__dirname,'data');
const USER=process.env.ADMIN_USER||'owner',PASS=process.env.ADMIN_PASSWORD||'';
if(PASS.length<8){console.error('Set ADMIN_PASSWORD (min 8 chars) before starting.');process.exit(1)}
const SECRET=process.env.SESSION_SECRET||crypto.createHmac('sha256','ss').update(PASS).digest('hex');
fs.mkdirSync(path.join(DATA,'uploads'),{recursive:true});
const db=new DatabaseSync(path.join(DATA,'shop.db'));
db.exec(`CREATE TABLE IF NOT EXISTS categories(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL,sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY,name TEXT NOT NULL,description TEXT DEFAULT '',price REAL DEFAULT 0,image TEXT DEFAULT '',category_id INTEGER,available INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,idem TEXT UNIQUE,name TEXT,phone TEXT,address TEXT,notes TEXT,items TEXT,total REAL,payment TEXT,status TEXT,created TEXT);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY,v TEXT);`);
const Q=(s,...a)=>db.prepare(s).all(...a),R=(s,...a)=>db.prepare(s).run(...a),G=(s,...a)=>db.prepare(s).get(...a);
if(!G('SELECT 1 x FROM categories')){
 const seed={'Rice Items':['Jeera Rice|Basmati rice tempered with cumin','Veg Fried Rice|Wok-tossed rice with vegetables','Curd Rice|Cool rice with yogurt and tempering'],
 'Chicken Items':['Chicken Curry|Home-style chicken gravy','Chicken Fry|Crisp spiced fried chicken','Butter Chicken|Creamy tomato chicken gravy'],
 'Biryani':['Chicken Biryani|Fragrant rice layered with chicken','Veg Biryani|Aromatic rice with mixed vegetables','Egg Biryani|Spiced rice with boiled eggs'],
 'Dosa':['Plain Dosa|Thin crisp rice-lentil crepe','Masala Dosa|Dosa filled with spiced potato','Set Dosa|Soft dosas served in a set'],
 'South Indian Food':['Idli Sambar|Steamed rice cakes with sambar','Medu Vada|Crisp lentil doughnuts','Upma|Savoury semolina breakfast'],
 'North Indian Food':['Paneer Butter Masala|Paneer in creamy tomato gravy','Dal Tadka|Yellow lentils with ghee tempering','Butter Naan|Soft tandoor-baked bread'],
 'Snacks':['Samosa|Crisp pastry with spiced filling','Veg Cutlet|Crumb-fried vegetable patty','French Fries|Golden salted potato fries'],
 'Beverages':['Masala Chai|Spiced milk tea','Fresh Lime Soda|Sweet or salted lime soda','Buttermilk|Spiced chilled buttermilk']};
 let s=0;for(const[c,items]of Object.entries(seed)){const id=R('INSERT INTO categories(name,sort) VALUES(?,?)',c,s++).lastInsertRowid;
 for(const it of items){const[n,d]=it.split('|');R('INSERT INTO products(name,description,price,category_id) VALUES(?,?,0,?)',n,d,id)}}
}
for(const[k,v]of Object.entries({phone:'',whatsapp:'',email:'',address:'',hours:'',map_embed:''}))R('INSERT OR IGNORE INTO settings VALUES(?,?)',k,v);
const STATUSES=['New Order','Accepted','Preparing','Ready','Out for Delivery','Completed','Cancelled'];
const send=(res,code,obj,h={})=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store',...h});res.end(JSON.stringify(obj))};
const body=(req,max=1e5)=>new Promise((ok,no)=>{let b=[],n=0;req.on('data',c=>{n+=c.length;if(n>max){no(Object.assign(new Error('Too large'),{code:413}));req.destroy()}else b.push(c)});req.on('end',()=>ok(Buffer.concat(b)));req.on('error',no)});
const jbody=async req=>{try{return JSON.parse((await body(req)).toString()||'{}')}catch(e){if(e.code)throw e;throw Object.assign(new Error('Bad JSON'),{code:400})}};
const sign=v=>crypto.createHmac('sha256',SECRET).update(v).digest('base64url');
const mkToken=()=>{const e=Date.now()+12*36e5;return e+'.'+sign('s'+e)};
const authed=req=>{const m=/(?:^|; )ss_admin=([^;]+)/.exec(req.headers.cookie||'');if(!m)return false;const[e,sg]=m[1].split('.');return !!sg&&+e>Date.now()&&safeEq(sg,sign('s'+e))};
const safeEq=(a,b)=>{const x=crypto.createHash('sha256').update(a).digest(),y=crypto.createHash('sha256').update(b).digest();return crypto.timingSafeEqual(x,y)};
const tries=new Map();
const str=(v,max)=>String(v??'').trim().slice(0,max);
const settings=()=>Object.fromEntries(Q('SELECT k,v FROM settings').map(r=>[r.k,r.v]));
const menu=()=>({categories:Q('SELECT * FROM categories ORDER BY sort,id'),products:Q('SELECT * FROM products ORDER BY id'),settings:settings()});
async function api(req,res,u){
 const m=req.method,p=u.pathname;
 if(m==='GET'&&p==='/api/menu')return send(res,200,menu());
 if(m==='POST'&&p==='/api/orders'){
  const b=await jbody(req),name=str(b.name,80),phone=str(b.phone,20).replace(/[\s-]/g,'').replace(/^(\+91|91|0)(?=\d{10}$)/,''),address=str(b.address,500),notes=str(b.notes,300),idem=str(b.key,64);
  const err={};if(name.length<2)err.name='Enter your full name';if(!/^[6-9]\d{9}$/.test(phone))err.phone='Enter a valid 10-digit mobile number';if(address.length<10)err.address='Enter your full delivery address';
  if(b.payment!=='COD')err.payment='Only Cash on Delivery is available';if(idem.length<8)err.key='Invalid request';
  if(!Array.isArray(b.items)||!b.items.length||b.items.length>50)err.items='Your cart is empty';
  if(Object.keys(err).length)return send(res,400,{error:Object.values(err)[0],fields:err});
  const dup=G('SELECT * FROM orders WHERE idem=?',idem);if(dup)return send(res,200,{order:fmt(dup),duplicate:true});
  const items=[];let total=0;
  for(const it of b.items){const q=Math.floor(+it.qty),pr=G('SELECT * FROM products WHERE id=?',+it.id);
   if(!pr||!pr.available||!(pr.price>0))return send(res,400,{error:`"${pr?pr.name:'An item'}" is not available right now. Please update your cart.`});
   if(!(q>=1&&q<=50))return send(res,400,{error:'Invalid quantity'});items.push({id:pr.id,name:pr.name,price:pr.price,qty:q});total+=pr.price*q}
  const id='SS-'+new Date().toISOString().slice(2,10).replace(/-/g,'')+'-'+crypto.randomBytes(3).toString('hex').toUpperCase();
  const o={id,idem,name,phone,address,notes,items:JSON.stringify(items),total:Math.round(total*100)/100,payment:'Cash on Delivery',status:'New Order',created:new Date().toISOString()};
  R('INSERT INTO orders VALUES(?,?,?,?,?,?,?,?,?,?,?)',...Object.values(o));
  if(process.env.GOOGLE_SHEET_WEBHOOK)fetch(process.env.GOOGLE_SHEET_WEBHOOK,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({...o,items:items.map(i=>`${i.name} x${i.qty} @${i.price}`).join('; ')})}).catch(e=>console.error('Sheet sync failed:',e.message));
  return send(res,201,{order:fmt(o)});
 }
 if(m==='POST'&&p==='/api/orders/lookup'){
 const b=await jbody(req);
 const id=str(b.id,40).toUpperCase();
 const phone=str(b.phone,20).replace(/[\s-]/g,'').replace(/^(\+91|91|0)(?=\d{10}$)/,'');
 if(!id||!/^[6-9]\d{9}$/.test(phone))
  return send(res,400,{error:'Enter valid Order ID and mobile number'});
 const o=G('SELECT * FROM orders WHERE id=? AND phone=?',id,phone);
 if(!o)return send(res,404,{error:'Order not found. Check your details.'});
 return send(res,200,{order:{id:o.id,name:o.name,phone:o.phone,items:JSON.parse(o.items),total:o.total,payment:o.payment,status:o.status,created:o.created}});
}
if(m==='POST'&&p==='/api/admin/login'){
  const ip=req.headers['x-forwarded-for']||req.socket.remoteAddress,t=tries.get(ip)||{n:0,t:Date.now()};if(Date.now()-t.t>9e5){t.n=0;t.t=Date.now()}
  if(t.n>=5)return send(res,429,{error:'Too many attempts. Try again in 15 minutes.'});
  const b=await jbody(req);if(safeEq(str(b.user,100),USER)&&safeEq(String(b.password||''),PASS)){tries.delete(ip);
   return send(res,200,{ok:true},{'Set-Cookie':`ss_admin=${mkToken()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${process.env.NODE_ENV==='production'||req.headers['x-forwarded-proto']==='https'?'; Secure':''}`})}
  t.n++;tries.set(ip,t);return send(res,401,{error:'Wrong username or password'});
 }
 if(!p.startsWith('/api/admin/'))return send(res,404,{error:'Not found'});
 if(!authed(req))return send(res,401,{error:'Please log in'});
 if(p==='/api/admin/logout')return send(res,200,{ok:true},{'Set-Cookie':'ss_admin=; HttpOnly; Path=/; Max-Age=0'});
 if(p==='/api/admin/me')return send(res,200,{ok:true});
 if(m==='GET'&&p==='/api/admin/orders')return send(res,200,{orders:Q('SELECT * FROM orders ORDER BY created DESC LIMIT 500').map(fmt),statuses:STATUSES});
 let x;
 if(m==='PUT'&&(x=/^\/api\/admin\/orders\/([\w-]+)\/status$/.exec(p))){const b=await jbody(req);if(!STATUSES.includes(b.status))return send(res,400,{error:'Invalid status'});R('UPDATE orders SET status=? WHERE id=?',b.status,x[1]);return send(res,200,{ok:true})}
 if(p==='/api/admin/upload'&&m==='POST'){const buf=await body(req,3e6),h=buf.subarray(0,12);
  const ext=h[0]===0xff&&h[1]===0xd8?'jpg':h.subarray(1,4).toString()==='PNG'?'png':h.subarray(0,4).toString()==='RIFF'&&h.subarray(8,12).toString()==='WEBP'?'webp':null;
  if(!ext)return send(res,400,{error:'Only JPG, PNG or WEBP images (max 3 MB)'});const f=crypto.randomBytes(8).toString('hex')+'.'+ext;fs.writeFileSync(path.join(DATA,'uploads',f),buf);return send(res,200,{url:'/uploads/'+f})}
 if(m==='GET'&&p==='/api/admin/menu')return send(res,200,menu());
 const pr=b=>{const n=str(b.name,100),price=Math.round(+b.price*100)/100,cid=+b.category_id;
  if(!n)throw Object.assign(new Error('Name is required'),{code:400});if(!(price>=0&&price<1e5))throw Object.assign(new Error('Enter a valid price'),{code:400});
  if(!G('SELECT 1 x FROM categories WHERE id=?',cid))throw Object.assign(new Error('Choose a category'),{code:400});
  const img=str(b.image,300);if(img&&!/^(https:\/\/|\/uploads\/)/.test(img))throw Object.assign(new Error('Image must be an https link or upload'),{code:400});
  return[n,str(b.description,300),price,img,cid,b.available?1:0]};
 if(m==='POST'&&p==='/api/admin/products'){const a=pr(await jbody(req));return send(res,201,{id:R('INSERT INTO products(name,description,price,image,category_id,available) VALUES(?,?,?,?,?,?)',...a).lastInsertRowid})}
 if((x=/^\/api\/admin\/products\/(\d+)$/.exec(p))){
  if(m==='PUT'){R('UPDATE products SET name=?,description=?,price=?,image=?,category_id=?,available=? WHERE id=?',...pr(await jbody(req)),+x[1]);return send(res,200,{ok:true})}
  if(m==='DELETE'){R('DELETE FROM products WHERE id=?',+x[1]);return send(res,200,{ok:true})}}
 if(m==='POST'&&p==='/api/admin/categories'){const n=str((await jbody(req)).name,60);if(!n)return send(res,400,{error:'Name required'});
  try{R('INSERT INTO categories(name,sort) VALUES(?,(SELECT COALESCE(MAX(sort),0)+1 FROM categories))',n)}catch{return send(res,400,{error:'Category already exists'})}return send(res,201,{ok:true})}
 if((x=/^\/api\/admin\/categories\/(\d+)$/.exec(p))){
  if(m==='PUT'){const n=str((await jbody(req)).name,60);if(!n)return send(res,400,{error:'Name required'});try{R('UPDATE categories SET name=? WHERE id=?',n,+x[1])}catch{return send(res,400,{error:'Name already used'})}return send(res,200,{ok:true})}
  if(m==='DELETE'){if(G('SELECT 1 x FROM products WHERE category_id=?',+x[1]))return send(res,400,{error:'Move or delete this category\'s products first'});R('DELETE FROM categories WHERE id=?',+x[1]);return send(res,200,{ok:true})}}
 if(m==='PUT'&&p==='/api/admin/settings'){const b=await jbody(req),lim={phone:20,whatsapp:20,email:100,address:300,hours:100,map_embed:600};
  if(b.map_embed&&!/^https:\/\/www\.google\.com\/maps\/embed/.test(b.map_embed))return send(res,400,{error:'Map link must start with https://www.google.com/maps/embed'});
  for(const k in lim)if(k in b)R('INSERT OR REPLACE INTO settings VALUES(?,?)',k,str(b[k],lim[k]));return send(res,200,{ok:true})}
 send(res,404,{error:'Not found'});
}
const fmt=o=>({...o,items:JSON.parse(o.items),idem:undefined});
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.webmanifest':'application/manifest+json'};
http.createServer(async(req,res)=>{
 const sec={'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY'};
 for(const k in sec)res.setHeader(k,sec[k]);
 try{const u=new URL(req.url,'http://x');
  if(u.pathname.startsWith('/api/'))return await api(req,res,u);
  let f=u.pathname==='/'?'/index.html':u.pathname==='/admin'?'/admin.html':decodeURIComponent(u.pathname);
  const root=f.startsWith('/uploads/')?DATA:path.join(__dirname,'public'),fp=path.join(root,f);
  if(!fp.startsWith(root)||!fs.existsSync(fp)||fs.statSync(fp).isDirectory()){res.writeHead(404);return res.end('Not found')}
  res.writeHead(200,{'Content-Type':MIME[path.extname(fp)]||'application/octet-stream','Cache-Control':f.startsWith('/uploads/')?'public,max-age=604800':'no-cache'});fs.createReadStream(fp).pipe(res);
 }catch(e){console.error(e);if(!res.headersSent)send(res,e.code>=400&&e.code<600?e.code:500,{error:e.code?e.message:'Server error'})}
}).listen(PORT,()=>console.log('Shanti Sagar Hotel running on port '+PORT));
