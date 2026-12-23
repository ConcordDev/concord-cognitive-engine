/**
 * The backdrops, as light falling on black: A is the team's first colour, B its
 * second, S a number that belongs to the team. Everything drifts slowly, and
 * nothing flashes faster than a storm cloud lighting up over a second or so.
 */
import type { Scene } from './world';

const LIB = `
precision highp float;
uniform vec2 R, M; uniform float T, S, K; uniform vec3 A, B;
float h1(float n){ return fract(sin(n*127.1+S*31.)*43758.5453); }
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))+S*17.)*43758.5453); }
float ns(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float v=0., a=.5; for(int i=0;i<4;i++){ v+=a*ns(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=.5; } return v; }
float sparks(vec2 p, float n, float rise){ p.y-=T*rise; vec2 g=p*n, i=floor(g), f=fract(g)-.5; float r=h2(i); vec2 o=vec2(h2(i+3.1),h2(i+7.7))-.5; o.x+=.18*sin(T*.8+r*6.3); return step(.72,r)*smoothstep(.09,0.,length(f-o*.7))*(.5+.5*sin(T*1.6+r*40.)); }
`;
const BODY: Record<Scene, string> = {
  lights: `for(int i=0;i<5;i++){ float k=float(i); vec2 d=p-vec2(-1.5+k*.75,1.15); float a=atan(d.x,-d.y)-.42*sin(T*.17+k*1.9+S*6.); float b=smoothstep(.17,0.,abs(a))*exp(-length(d)*.62); c+=mix(A,B,mod(k,2.)*.8)*b*(.55+.75*fbm(p*2.2+vec2(T*.05,k))); }`,
  city: `for(int L=0;L<3;L++){ float k=float(L), z=7.+k*5.; vec2 q=p+vec2(k*.37+S+T*.004*(3.-k),0.); float x=floor(q.x*z); float top=-.42+.95*pow(h1(x+k*31.),1.6)*(1.05-k*.26)+k*.1; float in_=step(p.y,top);
      vec2 w=vec2(q.x*z*4.,p.y*z*5.5), i=floor(w), f=fract(w); float on=step(.62,h2(i+k*9.))*(.55+.45*sin(T*(.15+h2(i)*.5)+h2(i+5.)*6.3)); float win=step(.22,f.x)*step(f.x,.8)*step(.3,f.y)*step(f.y,.78);
      c=mix(c, A*(.10-.02*k)+mix(B,vec3(1.,.93,.78),h2(i+2.)*.6)*win*on*(.62+.4*k), in_); }
      c+=A*.42*exp(-abs(p.y+.55)*1.5)*(1.-smoothstep(-.2,.9,p.y))+A*.25*fbm(p*1.6+T*.03)*smoothstep(-1.,1.,p.y);`,
  ember: `vec2 q=p*1.5; q.y-=T*.10; float f=fbm(q+vec2(fbm(q*1.7+T*.05),0.)*1.3); float up=smoothstep(1.1,-1.1,p.y); c+=A*pow(f,1.6)*up*1.9+B*pow(f,3.4)*up*3.2; c+=mix(B,vec3(1.,.8,.5),.35)*(sparks(p,5.,.14)+.7*sparks(p+2.,9.,.09));`,
  water: `vec2 q=p*1.1+S*9.; float deep=smoothstep(-1.1,1.1,p.y); q+=.5*vec2(fbm(q+T*.06),fbm(q+4.-T*.05)); float swell=fbm(q*vec2(1.1,2.3)+vec2(T*.05,-T*.03)); float net=pow(1.-abs(2.*ns(q*2.4+vec2(T*.10,T*.04))-1.),3.5)*pow(1.-abs(2.*ns(q*2.1-vec2(T*.07,-3.))-1.),2.); float shaft=pow(.5+.5*sin((p.x+p.y*.45)*2.6+fbm(p+T*.05)*3.+S*6.),3.); c+=mix(A,B,.55)*swell*(.12+.5*deep)+B*net*(.12+.5*deep)+B*shaft*deep*.3; c+=B*.6*sparks(p,6.,.06);`,
  ice: `vec2 g=p*2.1+S*5., i=floor(g), f=fract(g); float d1=9., d2=9.; float id=0.; for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 o=vec2(float(x),float(y)); vec2 r=o+vec2(h2(i+o),h2(i+o+4.3))-f; float d=dot(r,r); if(d<d1){ d2=d1; d1=d; id=h2(i+o); } else d2=min(d2,d); }
      float edge=sqrt(d2)-sqrt(d1); float gl=.5+.5*sin(id*6.3+T*.35+p.x*2.); c+=A*(.12+.34*id*gl)+mix(B,vec3(1.),.45)*smoothstep(.055,0.,edge)*(.25+.55*gl); c+=vec3(.9)*(.55*sparks(p,8.,-.07)+.4*sparks(p+3.,14.,-.05));`,
  storm: `vec2 q=p*vec2(1.1,1.7)+vec2(T*.05,S*7.); float f=fbm(q+fbm(q*1.8-T*.04)); float k=floor(T/7.), s=fract(T/7.)*7.; float fl=smoothstep(0.,.35,s)*smoothstep(1.9,.5,s); float x=(h1(k)-.5)*2.2; float bolt=x+.16*(ns(vec2(p.y*5.,k*9.))-.5)+.07*(ns(vec2(p.y*17.,k*3.))-.5);
      c+=mix(A,B,.35)*pow(f,1.6)*2.3*smoothstep(-1.,.7,p.y)+B*fl*exp(-abs(p.x-x)*1.7)*pow(f,1.3)*.9; c+=mix(B,vec3(1.),.6)*fl*.85*smoothstep(.014,0.,abs(p.x-bolt))*smoothstep(-.7,.2,p.y);
      vec2 r=vec2(p.x*46.+p.y*7.,p.y*1.6+T*2.1); c+=B*.10*step(.86,h1(floor(r.x)))*smoothstep(.5,1.,fract(r.y+h1(floor(r.x)+3.)));`,
  claw: `vec2 q=p; q.x+=.34*fbm(p*vec2(1.3,2.1)+S*9.); float s=q.x*3.1+p.y*(.8+S*.5); float w=fract(s), id=floor(s); float len=.35+.65*h1(id); float thick=(.16+.2*h1(id+5.))*smoothstep(1.15,.0,abs(p.y-(h1(id+2.)-.5)*.7)/len); float st=smoothstep(thick,thick*.72,abs(w-.5)); float light=.32+.68*smoothstep(1.5,.0,distance(p,vec2(1.3*sin(T*.16),.35*cos(T*.21))+M*.6));
      float fur=.75+.5*ns(vec2(p.x*60.+p.y*18.,p.y*5.)); c+=mix(A*.55,B*1.05,st)*light*fur*.72;`,
  wing: `for(int L=0;L<3;L++){ float k=float(L); vec2 q=mat2(.92,-.38,.38,.92)*p; q=q*vec2(2.6+k*.8,3.8+k)+vec2(S*4.+k*1.7,0.); float row=floor(q.y); q.x+=.5*mod(row,2.); vec2 f=vec2(fract(q.x)-.5,fract(q.y)); float shape=smoothstep(.02,-.05,abs(f.x)-.5*pow(max(0.,1.-f.y),.55)); float rib=smoothstep(.02,0.,abs(f.x)); float barb=.75+.25*sin((abs(f.x)*34.+f.y*42.)); float sheen=pow(.5+.5*sin(p.x*1.4+p.y*1.1-T*.32+k),3.); c+=mix(A,B,.18+.5*h2(vec2(floor(q.x),row)+k))*shape*barb*(.09+.36*sheen)*(1.-f.y*.6)+B*rib*shape*.16*sheen; }`,
  pinstripe: `float weave=.9+.1*sin(p.x*420.)*sin(p.y*420.); float fold=.5+.5*sin(p.x*1.7+fbm(p*vec2(1.2,.5)+T*.05+S*3.)*4.2+T*.09); float x=p.x+.035*(fold-.5); float ln=smoothstep(.0055,.0015,abs(fract(x*9.)-.5)/9.); float light=.28+.9*smoothstep(1.7,.0,distance(p,vec2(.9*sin(T*.13),.5)+M*.7)); c+=(A*(.22+.36*fold)+mix(B,vec3(1.),.4)*ln*(.35+.5*fold))*light*weave;`,
  stars: `c+=A*(.16+.5*fbm(p*1.2+vec2(T*.015,S*5.)))*smoothstep(-1.4,.9,p.y); for(int L=0;L<3;L++){ float k=float(L), z=2.2+k*2.6; vec2 g=p*z+vec2(T*.012*(k+1.),k*4.); vec2 i=floor(g), f=fract(g)-.5-(vec2(h2(i),h2(i+9.))-.5)*.6; float r=h2(i+3.); float a=atan(f.x,f.y)+r*.5; float m=cos(floor(.5+a/1.2566)*1.2566-a)*length(f); float sz=(.05+.15*r*r)*(1.-k*.2); float five=smoothstep(sz,sz*.82,m+.35*length(f)-.02); c+=mix(B,vec3(1.),.35+.3*r)*step(.45,r)*five*(.3+.6*pow(.5+.5*sin(T*.7+r*30.),2.)); }`,
  forge: `float br=ns(vec2(p.x*3.,p.y*150.))*.5+ns(vec2(p.x*9.,p.y*320.))*.5; float hot=smoothstep(.55,0.,abs(p.y+.62+.10*sin(p.x*2.+T*.2)+.12*fbm(p*3.+T*.1))); float band=pow(.5+.5*sin(p.x*1.3-T*.2+S*6.),5.); c+=mix(A,vec3(.55),.35)*(.12+.42*band)*(.55+.75*br); c+=B*hot*(.8+.5*fbm(p*4.-T*.2)); c+=mix(B,vec3(1.,.9,.7),.4)*(sparks(p,6.,.22)+.6*sparks(p+5.,11.,.16));`,
  ridge: `c+=mix(A,B,.3)*.5*smoothstep(-.7,1.1,p.y)*(.6+.6*fbm(p*1.3+T*.02)); c+=B*.55*smoothstep(.75,0.,distance(p,vec2(.55-S*1.2,.12))); for(int L=0;L<5;L++){ float k=float(L); float y=.42-k*.24+.62*(fbm(vec2(p.x*(.75+k*.38)+k*7.+S*20.+T*.006*(k+1.),k*3.))-.5)*(1.15-k*.08); float in_=smoothstep(.008,-.008,p.y-y); float mist=smoothstep(0.,.55,y-p.y); vec3 rock=mix(A*.62,A*.10,k/4.6); c=mix(c,mix(rock+B*.10*(1.-k/5.),A*.30,mist*(.55-.1*k)*(.6+.6*fbm(p*2.+T*.05+k))),in_); }`,
  velvet: `float w=p.x*4.6+1.3*fbm(vec2(p.x*1.1+S*7.,p.y*.35+T*.03))*2.; float f=.5+.5*sin(w+.25*sin(T*.18+p.y*1.5)); float light=.22+1.0*smoothstep(1.8,0.,distance(p,vec2(.8*sin(T*.12+S*5.),.7)+M*.6)); c+=A*(.10+.85*pow(f,2.4))*light+B*pow(f,14.)*.55*light; c+=B*.6*(sparks(p,7.,.03)+.5*sparks(p+4.,13.,.02));`,
  speed: `vec2 q=vec2(p.x+p.y*.36,p.y); for(int L=0;L<3;L++){ float k=float(L), z=13.+k*15.; float r=floor(q.y*z); float v=.16+.5*h1(r+k*50.); float x=fract(q.x*.32-T*v*.35+h1(r+k*9.)); float st=pow(x,5.)*step(x,.985)*step(.45,h1(r+k*3.)); float e=smoothstep(.5,.2,abs(fract(q.y*z)-.5)); c+=mix(A,B,step(.55,h1(r+k)))*st*e*(.95-k*.22); } c+=A*.30*fbm(vec2(q.x*.6-T*.12,q.y*3.));`,
  cloth: `vec2 q=p; float a=fbm(p*vec2(.8,.55)+vec2(T*.08,S*8.)); q+=.17*vec2(a,fbm(p*.9+5.+T*.06)); float w=q.x*4.6+q.y*2.1-T*.38+a*6.; float f=.5+.5*sin(w)+.22*sin(w*2.3+q.y*3.+1.); float sh=.13+.92*pow(clamp(f,0.,1.),1.5); float shine=pow(clamp(f,0.,1.),9.); float m=0.; if(K>3.5) m=smoothstep(.26,.24,abs(q.x*.62+q.y*.78)); else if(K>2.5) m=step(0.,q.x); else if(K>1.5) m=smoothstep(.02,-.02,sin(q.y*7.5)); else if(K>.5) m=smoothstep(.02,-.02,sin(q.x*7.5));
      float weave=.94+.06*sin(p.x*300.+p.y*160.)*sin(p.y*300.); vec3 dye=mix(A,B,m); float lamp=.5+.7*smoothstep(1.9,0.,distance(p,vec2(.7*sin(T*.14),.4)+M*.6)); c+=(dye*sh*.95+mix(dye,vec3(1.),.5)*shine*.22)*weave*lamp;`,
};
export const VERTEX = 'attribute vec2 v; void main(){ gl_Position=vec4(v,0.,1.); }';
export const fragment = (scene: Scene) => `${LIB}
void main(){ vec2 p=(2.*gl_FragCoord.xy-R)/R.y; vec3 c=vec3(0.); ${BODY[scene]}
  c+=mix(A,B,.5)*.12*smoothstep(1.1,0.,distance(p,M*vec2(R.x/R.y,1.)));
  c=c/(1.+c*.28); c+=(h2(gl_FragCoord.xy+T)-.5)*.012; gl_FragColor=vec4(max(c,0.),1.); }`;
