// The built-in sounds, all written in the patch language. Knobs run 0–1.
// They are starting points: any of them can be opened, bent or replaced.
const S = (group, code, knobs, more = {}) => ({ group, code: code.trim().replace(/\n\s+/g, '\n'), knobs, ...more });
const METAL = 'square(205.3)+square(304.4)+square(369.6)+square(522.7)+square(635.2)+square(800)';

export const SOUNDS = {
  // ── bass ──
  'Sub bass': S('Bass', `
    env = adsr(.006,.2,.9,.09)
    out = drive(sine(f) + sine(f*2)*Warmth*.3, 1+Warmth*3)*env`, { Warmth: 0.3 }, { mono: true, glide: 0.04 }),
  'Round bass': S('Bass', `
    env = adsr(.003,.35,.55,.08)
    body = sine(f, sine(f)*(.4+Bite*2.2)*perc(0,.35)) + tri(f)*.35
    out = lp(drive(body,1+Bite*2), 300+Bright*3500,.1)*env`, { Bite: 0.4, Bright: 0.4 }, { mono: true, glide: 0.03 }),
  'Analog bass': S('Bass', `
    env = adsr(.003,.3,.5,.1)
    flt = perc(0,.12+Decay*.7)
    osc = saw(f, voices=2, detune=7, spread=0)*.7 + pulse(f/2,.45)*.5
    out = ladder(osc, 70+f*.8+flt*Bite*4200+Bright*1800, .15+Squelch*.7, 1.6)*env`, { Bite: 0.45, Bright: 0.25, Decay: 0.35, Squelch: 0.2 }, { mono: true, glide: 0.03 }),
  'Acid bass': S('Bass', `
    env = adsr(.002,.25,.7,.03)
    flt = perc(0,.12+Decay*.9)*(.35+vel*vel)
    osc = mix(saw(f), square(f)*.8, Shape)
    out = drive(ladder(osc, 120+Cutoff*Cutoff*3800+flt*(400+Bite*5200), .5+Squelch*.52, 2), 1+Dirt*6)*env`, { Cutoff: 0.3, Squelch: 0.75, Bite: 0.5, Decay: 0.3, Dirt: 0.35, Shape: 0 }, { mono: true, glide: 0.07 }),
  'Reese bass': S('Bass', `
    env = adsr(.01,.3,.9,.12)
    osc = saw(f, voices=4, detune=10+Growl*34, spread=.5) + saw(f*1.006)*.5
    move = 1 + lfo(.23)*.35*Movement
    body = lp4(drive(osc,1.5+Growl*3), (180+Bright*2600)*move,.2)
    out = (body + sine(f)*.8)*env`, { Growl: 0.45, Bright: 0.35, Movement: 0.5 }, { mono: true, glide: 0.05 }),
  'Growl bass': S('Bass', `
    env = adsr(.004,.2,.95,.06)
    wob = uni(lfo(bps*(.5+floor(Rate*7.9)*.5)))
    osc = sine(f, (sine(f)*3 + sine(f*2)*2)*(.3+Talk*2.2)*(.25+wob)) + saw(f, voices=3, detune=16)*.4
    talk = formant(drive(osc,2), 3.6-wob*3.2*Talk, 1)
    out = drive(mix(osc, talk*1.4, Talk) , 1.5+Dirt*8)*env + sine(f/1)*.7*env`, { Rate: 0.4, Talk: 0.6, Dirt: 0.4 }, { mono: true, glide: 0.04 }),
  '808 bass': S('Bass', `
    p = f*(1 + 1.6*perc(0,.05)*Punch)
    env = adsr(.002,.5+Length*3,Length*.25,.12+Length*.25)
    tone = sine(p)
    out = lp(drive(tone*(1+Dirt), 1+Dirt*9),700+Dirt*4500,.05)*env + bp(noise(),2500,.3)*perc(0,.012)*Punch*.5`, { Punch: 0.5, Length: 0.6, Dirt: 0.3 }, { mono: true, glide: 0.09 }),
  'FM bass': S('Bass', `
    env = adsr(.002,.5,.35,.07)
    m = sine(f*1)*perc(0,.4)*(1+Bite*4) + sine(f*3)*perc(0,.07)*Bite*2.5
    out = (sine(f, m) + sine(f/2)*.4)*env`, { Bite: 0.45 }, { mono: true, glide: 0 }),
  'Finger bass': S('Bass', `
    s = pluck(f, 3-Mute*2.5, .28+Bright*.4, pos=.14)
    body = s + bp(s, 110, .4)*.8 + sine(f)*.25*adsr(.004,.6,.2,.08)
    out = lp(drive(body,1.4), 700+Bright*4500,.1)*adsr(.001,1,1,.07) + bp(noise(),1200,.4)*perc(0,.018)*.12`, { Bright: 0.4, Mute: 0.2 }, { mono: true, glide: 0.02 }),
  'Upright bass': S('Bass', `
    s = pluck(f*(1+perc(0,.06)*.01), 1.6, .16+Bright*.25, pos=.3)
    body = s*1.1 + bp(s,95,.5) + bp(s,210,.6)*.6
    out = lp(body,900+Bright*2500,.05)*adsr(.004,1,1,.1) + bp(noise(),650,.5)*perc(0,.03)*.15*Finger`, { Bright: 0.3, Finger: 0.5 }, { mono: true, glide: 0.03 }),
  'Jump kick': S('Bass', `
    p = f*(1 + 1.3*perc(0,.16) + 5*perc(0,.032))
    env = slew(clamp((.17+Tail*.24-t)/.05, 0, 1), .004)*(1.05-t*1.1)
    body = sine(p)*env
    grit = fold(body*(1.3+Dirt*1.6) + .22*env, 1.15)
    one = drive(peak(hp(grit,95), 260+f, .25, 7), 5+Dirt*12)
    two = drive(peak(peak(hp(one,150), 850, .25, 6), 3100, .15, 12), 5+Dirt*11)
    crunch = lp(two, 12000)*(.7+.4*perc(0,.16))*env
    tok = sine(380+3200*perc(0,.011))*perc(0,.028)*Tok*2 + hp(noise(),3000)*perc(0,.02)*Tok*1.6
    sub = drive(sine(p)*env, 2.2)
    out = clip(sub*.72 + crunch*(.55+Dirt*.5) + tok, 1.3)`, {Dirt: 0.5, Tok: 0.6, Tail: 0.35}, { mono: true }),
  'Offbeat bass': S('Bass', `
    env = adsr(.012,.12,.7,.045)
    s = saw(f, voices=3, detune=13, spread=.25) + square(f*.998)*.6
    flt = ladder(s, 160+f+Bright*1700+env*env*1500, .35, 2)
    grit = drive(peak(hp(flt,70), 520, .3, 6), 2+Dirt*9)
    out = (grit*.8 + sine(f)*.5)*env`, {Bright: 0.45, Dirt: 0.55}, { mono: true }),

  'Grind bass': S('Bass', `
    env = adsr(.004,.25,.7,.06)
    g = grind(f, (.7+Snarl*2.4)*(.45+perc(0,.4)*.55)) + saw(f*1.003, voices=3, detune=15, spread=.7)*(.25+Snarl*.4)
    teeth = drive(peak(hp(g,130), 650+perc(0,.3)*900, .25, 7), 3+Snarl*9)
    out = (lp(teeth, 700+Bright*5200+perc(0,.12)*1800,.15)*.85 + sine(f)*.7)*env`, { Snarl: 0.45, Bright: 0.4 }, { mono: true, glide: 0.05 }),
  'Fallen 808': S('Bass', `
    p = f*(1+1.2*perc(0,.045))
    env = adsr(.002,.6+Length*3,.3+Length*.3,.12)
    s = sine(p) + sine(p*2)*.1
    dirt = drive(hp(drive(s, 3+Dirt*14),120), 2+Dirt*5)
    out = (drive(s,1.6)*.9 + lp(dirt,900+Dirt*3000,.1)*(.12+Dirt*.4))*env + hp(noise(),2500)*perc(0,.006)*.3`, { Length: 0.5, Dirt: 0.45 }, { mono: true, glide: 0.11 }),
  'Rolling bass': S('Bass', `
    env = adsr(.003,.12,.55,.035)
    s = saw(f, voices=2, detune=9, spread=0) + pulse(f, .32+lfo(.21)*.1)*.7
    flt = ladder(s, 110+f+Bright*900+perc(0,.15)*Bite*2600*vel, .3, 2)
    out = (drive(flt,2)*.75 + sine(f)*Sub)*env`, { Bite: 0.55, Bright: 0.4, Sub: 0.42 }, { mono: true }),

  // ── keys ──
  'Grand piano': S('Keys', `out = piano(f, vel, .25+Bright*.75, .5+Sustain)`, { Bright: 0.55, Sustain: 0.6 }, { voices: 20 }),
  'Felt piano': S('Keys', `
    p = piano(f, vel*.5, Bright*.45, .4+Sustain*.8, detune=1.6)
    noise1 = lp(noise(),900)*perc(.004,.07)*Mechanics*.05
    out = lp(p, 900+Bright*4500,.02) + noise1`, { Bright: 0.4, Sustain: 0.5, Mechanics: 0.5 }, { voices: 20 }),
  'Old upright': S('Keys', `
    p = piano(f, vel, .3+Bright*.6, .5, detune=2+Honky*7)
    out = peak(hp(p,90),700,.2,4)`, { Bright: 0.5, Honky: 0.4 }, { voices: 18 }),
  'Electric piano': S('Keys', `
    body = sine(f, sine(f)*(.15+vel*vel*Bark*2.4)*perc(0,1.1))
    tine = sine(f*14.02)*perc(0,.18)*vel*.12*Tine
    wob = lfo(4.6)*Wobble*.35
    s = (body+tine)*adsr(.002,2.6,.12,.18)
    out = pan(s*(1+wob*.3), wob)`, { Bark: 0.5, Tine: 0.5, Wobble: 0.4 }, { voices: 16 }),
  'Reed piano': S('Keys', `
    s = wave(f, partials='1 .5 .32 .12 .16 .05 .06')*(.6+vel*.4) + square(f)*.12*vel
    out = lp(drive(s,1+Bark*4*vel),700+vel*2500+Bark*2500,.08)*adsr(.003,1.4,.18,.12)*(1+lfo(5.6)*Wobble*.4)`, { Bark: 0.4, Wobble: 0.3 }, { voices: 16 }),
  'Organ': S('Keys', `
    vib = 1+lfo(6.6)*.004*Leslie
    s = wave(f*vib/2, partials='.8 1 .7 .7 0 .35 0 .5 0 .15 0 .2')
    click1 = hp(noise(),1500)*perc(0,.01)*.2*Click
    out = pan(drive(s,1+Dirt*4)*(1+lfo(6.6)*.18*Leslie), lfo(6.6,phase=.25)*.4*Leslie)*adsr(.004,.1,1,.03) + click1`, { Leslie: 0.5, Dirt: 0.25, Click: 0.4 }, { voices: 16 }),
  'Clav': S('Keys', `
    s = pluck(f,.9,.75+Bright*.25,pos=.07) + pulse(f,.12)*.25*perc(0,.5)
    out = hp(bp(s, 800+perc(0,.12)*vel*Bite*3500+Bright*1500,.35)*1.6 + s*.4,160)*adsr(.001,.8,.5,.03)`, { Bright: 0.5, Bite: 0.6 }, { voices: 12 }),
  'Warm keys': S('Keys', `
    env = adsr(.008,.9,.45,.3)
    s = tri(f, voices=3, detune=6, spread=.6) + saw(f, voices=2, detune=9, spread=.8)*.35
    out = lp(s, 350+f*.6+Bright*3500*(.3+env*.7),.12)*env`, { Bright: 0.4 }),
  'House stab': S('Keys', `
    env = adsr(.002,.25+Length*.6,Length*.3,.12)
    s = saw(f, voices=3, detune=11) + square(f)*.5 + saw(f*1.4983)*.22
    out = lp4(drive(s,1.6), 400+Bright*3000+perc(0,.25)*3800*Bite,.25)*env`, { Bright: 0.4, Bite: 0.5, Length: 0.3 }),

  // ── leads ──
  'Supersaw': S('Lead', `
    env = adsr(.004+Soft*.4,.4,.75,.12+Soft*.8)
    s = saw(f, voices=7, detune=10+Wide*32, spread=1) + saw(f*2, voices=3, detune=14, spread=.8)*.25
    out = hp(lp(s, 500+Bright*Bright*13000,.1), 90+f*.4)*env`, { Bright: 0.65, Wide: 0.5, Soft: 0.1 }, { voices: 14 }),
  'Soft lead': S('Lead', `
    vib = 1+lfo(5.1)*.005*Vibrato*min(1,t*2.5)
    s = tri(f*vib) + sine(f*vib*2)*.18 + saw(f*vib)*.3*Bright
    out = lp(s,900+Bright*5200,.1)*adsr(.02,.2,.85,.14)`, { Bright: 0.4, Vibrato: 0.5 }, { mono: true, glide: 0.06 }),
  'Mono lead': S('Lead', `
    vib = 1+lfo(5.6)*.006*Vibrato*min(1,t*2)
    s = saw(f*vib, voices=2, detune=8, spread=0) + pulse(f*vib,.35+lfo(.4)*.1)*.6
    env = adsr(.004,.3,.8,.12)
    out = ladder(s, 500+Bright*5500+perc(0,.4)*Bite*4000,.25+Bite*.3,1.8)*env`, { Bright: 0.5, Bite: 0.4, Vibrato: 0.4 }, { mono: true, glide: 0.05 }),
  'Chip lead': S('Lead', `
    vib = 1+lfo(6)*.007*Vibrato*min(1,t*3)
    out = pulse(f*vib, .125+Width*.375)*adsr(.001,.15,.7,.03)`, { Width: 0.3, Vibrato: 0.4 }, { mono: true }),
  'Tearing lead': S('Lead', `
    env = adsr(.003,.2,.9,.08)
    s = sync(f, 1.2+Tear*5*(.35+perc(0,.6)*.65)) + sync(f*1.004, 1.2+Tear*5)*.6
    out = lp(drive(s,1+Dirt*6),7000,.1)*env`, { Tear: 0.5, Dirt: 0.3 }, { mono: true, glide: 0.05 }),
  'Whistle': S('Lead', `
    vib = 1+lfo(5.4)*.008*Vibrato*min(1,t*2)
    air = bp(noise(),f*2,.85)*Air*.5
    out = (sine(f*vib)+air)*adsr(.04,.1,.9,.12)`, { Vibrato: 0.5, Air: 0.3 }, { mono: true, glide: 0.08 }),
  'Voice lead': S('Lead', `
    vib = 1+lfo(5.3)*.007*min(1,t*1.8)
    s = saw(f*vib, voices=2, detune=6, spread=.3) + noise()*.05*Breath
    v = formant(s, Vowel*4+lfo(.31)*Move*1.2, 1+Size*.3-.15)
    out = lp(v*1.5+s*.05,6500)*adsr(.03,.2,.85,.16)`, { Vowel: 0.1, Move: 0.3, Breath: 0.4, Size: 0.5 }, { mono: true, glide: 0.07 }),
  'Rust lead': S('Lead', `
    p = f*(1 - perc(0,.055)*.07*Slide)
    s = saw(p, voices=7, detune=9+Wide*24, spread=.95) + square(p*1.003)*.45 + saw(p*2, voices=3, detune=16, spread=.8)*.4
    d = drive(hp(s,180), 2.5+Dirt*10)
    env = adsr(.003,.22,.78,.1)
    out = lp(peak(d, 2400, .2, 4), 700+Bright*9500+perc(0,.14)*2600, .1)*env`, {Bright: 0.65, Dirt: 0.5, Wide: 0.5, Slide: 0.6}, { voices: 8 }),
  'Screech': S('Lead', `
    tear = 1.5 + Tear*4.5*(.35 + perc(0,.4)*.65)
    x = drive(sync(f, tear) + sync(f*1.006, tear)*.7, 5)
    w = formant(x, 2.2+lfo(bps*2)*1.6, 1.25)
    out = drive(w*2 + bp(x, 2600, .5)*.8, 3+Dirt*6)*adsr(.004,.1,.9,.05)`, {Tear: 0.55, Dirt: 0.5}, { mono: true, glide: 0.08 }),

  // ── pads and ensembles ──
  'Warm pad': S('Pad', `
    env = adsr(.15+Attack*2,1,.85,.5+Release*4)
    s = saw(f, voices=5, detune=13, spread=1) + pulse(f/2,.4+lfo(.17,phase=-1)*.12)*.3
    out = hp(lp4(s, 250+Bright*3200*(.7+uni(lfo(.09,phase=-1))*.5),.12),70+f*.25)*env`, { Attack: 0.25, Bright: 0.4, Release: 0.3 }, { voices: 14 }),
  'Glass pad': S('Pad', `
    env = adsr(.3+Attack*2,1.5,.8,1+Release*4)
    s = sine(f, sine(f*3.01)*(.2+Shine*1.3)*uni(lfo(.13,phase=-1))) + sine(f*2.004, sine(f*7)*Shine*.6)*.3
    d = delay(s,.017+lfo(.21)*.003,.2)
    out = stereo(s+d*.4, s*.7+d*.8)*env`, { Attack: 0.3, Shine: 0.4, Release: 0.4 }, { voices: 14 }),
  'String section': S('Pad', `
    vib = 1+lfo(5.1+rand(0,.6),phase=-1)*.0035*min(1,t*1.6)
    env = adsr(.07+Attack*.9,.5,.88,.28)
    s = saw(f*vib, voices=6, detune=15, spread=.95) + pink(stereo=1)*.05*perc(.02,.3)
    out = hp(peak(lp(s, 700+Bright*6500*(.6+env*.4),.08), 1100,.1,3), 120+f*.3)*env`, { Attack: 0.2, Bright: 0.45 }, { voices: 16 }),
  'Pizzicato': S('Pad', `
    s = pluck(f*(1+rand(-.002,.002)), .35+Length*.6, .35+Bright*.3, pos=.35)
    out = s + bp(s,420,.5)*.6 + bp(noise(),900,.3)*perc(0,.02)*.1`, { Length: 0.3, Bright: 0.4 }, { voices: 14 }),
  'Choir': S('Pad', `
    vib = 1+lfo(4.7+rand(0,1),phase=-1)*.006*min(1,t)
    env = adsr(.12+Attack*1.2,.5,.9,.4)
    s = saw(f*vib, voices=5, detune=17, spread=.9) + noise(stereo=1)*.12*Breath
    v = formant(s, Vowel*4, 1.05)
    out = hp(lp(v*1.6+s*.06,5200),110)*env`, { Vowel: 0.05, Breath: 0.4, Attack: 0.3 }, { voices: 14 }),
  'Drone': S('Pad', `
    env = adsr(1.5,1,1,3)
    s = saw(f, voices=4, detune=9, spread=1) + saw(f*1.5, voices=2, detune=8)*.25 + sine(f/2)*.7
    out = lp4(drive(s,1+Dirt*5), 120+Bright*1800*(.4+uni(lfo(.05,phase=-1))),.35)*env`, { Dirt: 0.3, Bright: 0.4 }, { voices: 6 }),
  'Air': S('Pad', `
    env = adsr(.5+Attack*2,1,1,1.5)
    n = noise(stereo=1)
    out = (bp(n,f,.985)*7 + bp(n,f*2,.985)*4 + sine(f)*.12)*env`, { Attack: 0.3 }, { voices: 10 }),

  // ── plucked and struck ──
  'Soft pluck': S('Pluck', `
    env = perc(.001,.35+Length*2)
    s = tri(f, voices=2, detune=8, spread=.7) + saw(f, voices=2, detune=10, spread=.8)*.5
    out = lp4(s, 180+f*.7+env*env*(600+Bright*6500),.2)*env`, { Bright: 0.4, Length: 0.35 }),
  'Trance pluck': S('Pluck', `
    env = perc(.001,.3+Length*1.6)
    s = saw(f, voices=5, detune=16, spread=1) + square(f*2)*.15
    out = hp(lp(s, 250+perc(0,.25+Length*.4)*(1500+Bright*11000),.25),150)*env`, { Bright: 0.5, Length: 0.35 }),
  'Nylon guitar': S('Pluck', `
    s = pluck(f, 2.2, .25+Bright*.35, pos=.27)
    body = s + bp(s,105,.6)*.5 + bp(s,220,.6)*.45 + bp(s,430,.5)*.2
    out = body*adsr(.001,3,1,.1) + bp(noise(),2200,.4)*perc(0,.014)*.08*Nail`, { Bright: 0.45, Nail: 0.5 }, { voices: 12 }),
  'Steel guitar': S('Pluck', `
    a = pluck(f, 3.6, .55+Bright*.4, pos=.16)
    b = pluck(f*1.0015, 3.4, .5+Bright*.4, pos=.22)
    s = stereo(a*.7+b*.3, a*.3+b*.7)
    out = hp(s + bp(s,190,.5)*.5,75)*adsr(.001,3,1,.12) + hp(noise(),3500)*perc(0,.012)*.09`, { Bright: 0.5 }, { voices: 14 }),
  'Clean electric': S('Pluck', `
    s = pluck(f, 3.2, .5+Bright*.35, pos=.11)
    out = lp(peak(drive(s,1.3+Dirt*8),2400,.2,5),5200,.1)*adsr(.001,3,1,.1)`, { Bright: 0.5, Dirt: 0.15 }, { voices: 12 }),
  'Distorted guitar': S('Pluck', `
    s = pluck(f, 7, .72, pos=.13) + pluck(f*1.003, 7, .7, pos=.17)
    amp = drive(hp(s,110)*(2+Gain*9), 5+Gain*14)
    cab = lp4(peak(peak(hp(amp,85),420,.1,-3),2300,.2,5), 3300+Bright*2600,.18)
    out = cab*adsr(.001,3,1,.05)`, { Gain: 0.6, Bright: 0.5 }, { voices: 6 }),
  'Harp': S('Pluck', `
    s = pluck(f, 4.5, .4+Bright*.3, pos=.42)
    out = s + bp(s,300,.4)*.3`, { Bright: 0.4 }, { voices: 20 }),
  'Koto': S('Pluck', `
    s = pluck(f*(1+perc(0,.05)*.014*Bend), 2.4, .82, pos=.09)
    out = s + bp(s,950,.6)*.5`, { Bend: 0.5 }, { voices: 14 }),
  'Kalimba': S('Pluck', `
    hit = click() + bp(noise(),1800,.4)*perc(0,.006)*.02
    out = modes(hit, f, ratios='1 5.42 6.8 13.1', decays='1.3 .22 .12 .05', gains='1 .16 .07 .05') + bp(noise(),500,.6)*perc(0,.03)*.12*Thumb`, { Thumb: 0.5 }, { voices: 16 }),
  'Marimba': S('Pluck', `
    out = modes(click(), f, ratios='1 3.93 9.2', decays='.75 .14 .05', gains='1 .28 .12') + bp(noise(),700,.4)*perc(0,.016)*.14*Mallet`, { Mallet: 0.5 }, { voices: 16 }),
  'Vibraphone': S('Pluck', `
    s = modes(click(), f, ratios='1 4 10.2', decays='4.5 1.1 .15', gains='1 .18 .06')
    out = s*(1-Motor*.35+lfo(5.2)*Motor*.35)*adsr(.001,5,1,.35)`, { Motor: 0.4 }, { voices: 16 }),
  'Music box': S('Pluck', `
    out = modes(click(), f*2, ratios='1 2.02 5.2 8.1', decays='1.8 .7 .25 .1', gains='1 .12 .2 .08') + hp(noise(),5000)*perc(0,.004)*.06`, {}, { voices: 18 }),
  'Bell': S('Pluck', `
    out = modes(click(), f, ratios='.5 1 1.183 1.506 2 2.51 2.66 3.01 4.1', decays='5 4 3.2 2.6 2 1.4 1.2 1 .6', gains='.4 .8 .6 .35 .6 .25 .2 .2 .12')*(.5+Long*.5)*perc(.0005,2+Long*8)`, { Long: 0.5 }, { voices: 10 }),
  'FM bell': S('Pluck', `
    m = sine(f*3.5)*(1+Shine*4)*perc(0,1.1)
    out = (sine(f, m) + sine(f*2.003, m*.4)*.3)*perc(.001,1.2+Long*4)`, { Shine: 0.4, Long: 0.4 }, { voices: 16 }),
  'Glass': S('Pluck', `
    s = modes(click(), f*2, ratios='1 2.32 4.25 6.63', decays='3 1.6 .8 .4', gains='1 .5 .25 .12')
    out = stereo(s, delay(s,.011,.1)*.9+s*.2)*perc(.002,4)`, {}, { voices: 14 }),

  // ── angelic ──
  'Angel voice': S('Angelic', `
    vib = 1 + lfo(5.1+rand(0,.5))*.007*Tremble*min(1,t*1.3) + lfo(1.3,shape='smooth',phase=-1)*.0025
    v = vox(f*vib, Vowel*4, .12+Breath*.5, 1.04)
    out = hp(v,180)*adsr(.09+Soft*.5,.3,.9,.35)`, { Vowel: 0.05, Breath: 0.35, Tremble: 0.45, Soft: 0.3 }, { voices: 6, glide: 0.05 }),
  'Angel choir': S('Angelic', `
    d = 1 + lfo(4.6+rand(0,1),phase=-1)*.005*min(1,t)
    a = vox(f*d*1.004, Vowel*4, .3+Breath*.5, 1)
    b = vox(f*.9955, Vowel*3.4+lfo(.2,shape='smooth',phase=-1)*.4, .35+Breath*.5, .94)
    c = vox(f*(1+lfo(.9,shape='smooth',phase=-1)*.004), Vowel*4, .3+Breath*.5, 1.09)
    out = hp(stereo(a+c*.5, b+c*.5),140)*adsr(.18+Attack*1.6,.6,.92,.7)`, { Vowel: 0.7, Breath: 0.4, Attack: 0.3 }, { voices: 8 }),
  'Halo': S('Angelic', `
    env = adsr(.02+Soft*.8,.6,.8,.6)
    s = saw(f, voices=7, detune=14+Wide*20, spread=1) + sine(f*2.002)*.4
    air = bp(noise(stereo=1), f*4, .8)*.5*Air
    out = hp(lp(s,700+Bright*Bright*9000+env*900,.05)+air,220)*env`, { Bright: 0.45, Wide: 0.5, Air: 0.4, Soft: 0.3 }, { voices: 10 }),
  'Star dust': S('Angelic', `
    out = (cloud(f, 10+Density*50, .08+Long*.5, 6+Haze*40, ratios='1 2 2 3 4 6') + sine(f)*.08)*adsr(.2,.5,.9,1)`, { Density: 0.4, Long: 0.4, Haze: 0.3 }, { voices: 6 }),
  'Ice keys': S('Angelic', `
    m = sine(f*3.0005)*perc(0,.5)*(.2+Ice*1.8) + sine(f*7.01)*perc(0,.06)*Ice*.9
    s = stereo(sine(f*1.0012, m), sine(f*.9988, m*.9)) + tri(f*2)*.12*perc(0,1.2)
    out = s*adsr(.002,.5+Long*2.5,.12,.4+Long)`, { Ice: 0.45, Long: 0.5 }, { voices: 14 }),
  'Cathedral': S('Angelic', `
    vib = 1+lfo(5.8)*.0025
    s = wave(f*vib, partials='1 .7 .1 .6 0 .3 0 .45 0 0 0 .2', voices=3, detune=5, spread=.9) + wave(f/2, partials='1 0 .4')*.4 + hp(noise(stereo=1),3000)*.02
    out = lp(s,900+Bright*7000,.02)*adsr(.09,.1,1,.35)`, { Bright: 0.4 }, { voices: 12 }),
  'Heaven strings': S('Angelic', `
    vib = 1+lfo(4.8+rand(0,.8),phase=-1)*.004*min(1,t*1.2)
    s = saw(f*vib, voices=7, detune=19, spread=1) + saw(f*2*vib, voices=3, detune=14, spread=1)*.3
    out = hp(lp(s,900+Bright*8000,.04),260)*adsr(.35+Attack*1.5,.8,.9,.9)`, { Attack: 0.3, Bright: 0.5 }, { voices: 12 }),
  'Glass harp': S('Angelic', `
    rub = bp(noise(),f,.985)*3
    s = sine(f*(1+lfo(3.8)*.0015)) + sine(f*2.76)*.05 + rub*.2
    out = pan(s, lfo(.3,phase=-1)*.4)*adsr(.35,.3,.95,.9)*(1+lfo(4.4)*.12)`, {}, { voices: 8 }),
  // ── murk ──
  'Drowned piano': S('Murk', `
    p = piano(f, vel*.7, .2, .9, detune=3)
    tape = delay(p, .02+lfo(.7,shape='smooth',phase=-1)*.004*Warp+lfo(6.1)*.0002*Warp, 0)
    q = drive(lp(tape, 500+Surface*3500,.12)*2, 1.5+Warp*3)
    out = q + bp(noise(),700,.4)*perc(.003,.09)*.03`, { Surface: 0.35, Warp: 0.6 }, { voices: 16 }),
  'Cassette guitar': S('Murk', `
    w = 1 + lfo(.9,shape='smooth',phase=-1)*.007*Warp + lfo(7)*.0011*Warp
    s = pluck(f*w, 3.2, .42, pos=.18) + pluck(f*w*1.004, 3, .38, pos=.24)*.6
    out = hp(lp(drive(s*1.5, 1.4+Dirt*5), 1500+Bright*3500,.15),95)*adsr(.001,3,1,.15)`, { Bright: 0.4, Warp: 0.5, Dirt: 0.35 }, { voices: 12 }),
  'Shoegaze wall': S('Murk', `
    w = 1 + lfo(1.1,shape='smooth',phase=-1)*.008*Sway
    s = pluck(f*w, 9, .7, pos=.14) + pluck(f*w*1.006, 9, .66, pos=.2) + saw(f*w, voices=3, detune=22, spread=1)*.22
    amp = drive(hp(s,120)*(3+Gain*9), 6+Gain*12)
    d = delay(amp,.019+lfo(.4)*.003,.15)
    out = lp4(peak(stereo(amp, amp*.3+d*.9),700,.2,3), 1500+Bright*3500,.08)*adsr(.05,3,1,.4)`, { Gain: 0.5, Bright: 0.4, Sway: 0.5 }, { voices: 8 }),
  'Fog pad': S('Murk', `
    env = adsr(.4+Attack*2,1,.9,1.5)
    s = saw(f*(1+lfo(.5,shape='smooth',phase=-1)*.006), voices=5, detune=20, spread=1) + pink(stereo=1)*.12 + sine(f/2)*.4
    out = lp4(drive(s,2), 160+f*.6+Bright*1500*(.6+lfo(.11,phase=-1)*.4),.2)*env`, { Attack: 0.3, Bright: 0.35 }, { voices: 10 }),
  'Black organ': S('Murk', `
    s = wave(f/2, partials='1 .8 .5 0 .4 0 0 .3')+wave(f*1.003, partials='1 0 .6 0 .3')*.6
    out = lp(drive(s, 2+Dirt*9)*(1+lfo(5.4)*.1), 500+Bright*3800,.15)*adsr(.02,.1,1,.1)`, { Dirt: 0.45, Bright: 0.35 }, { voices: 8 }),
  'Lone cello': S('Murk', `
    vib = 1+lfo(5.2)*.006*min(1,t*1.4)
    b = bowed(f*vib, .35+Press*.45, .3+Bright*.6)
    out = lp(b+bp(b,230,.4)*.7+bp(b,480,.4)*.4, 1200+Bright*4500,.05)*adsr(.12,.3,.95,.3)`, { Press: 0.35, Bright: 0.45 }, { mono: true, glide: 0.09 }),
  'Bowed iron': S('Murk', `
    b = bowed(f*(1+lfo(.6,shape='smooth')*.004), .7+Force*.3, .7)
    out = lp(drive(b + comb(b, f*1.4983, .8, .3)*.35, 2+Force*5),700+Bright*4500,.15)*adsr(.3,.4,1,.8)`, { Force: 0.4, Bright: 0.4 }, { voices: 4 }),
  'Throat': S('Murk', `
    v = vox(f*(1+lfo(4.2)*.004), 3+lfo(.15,shape='smooth',phase=-1)*Move*1.2, .2+Breath*.4, .82)
    out = (drive(v*1.5,1.5+Dirt*4)+sine(f)*.25)*adsr(.25,.4,.95,.6)`, { Move: 0.5, Breath: 0.3, Dirt: 0.3 }, { voices: 6 }),
  'Toy box': S('Murk', `
    w = 1+lfo(1.7,shape='smooth',phase=-1)*.008*Broken
    s = modes(click(), f*2*(1+rand(-.004,.004)*Broken), ratios='1 2.76 5.4', decays='.7 .25 .1', gains='1 .4 .2')
    out = crush(lp(s*w,3800),9,1+Broken*4) + bp(noise(),2600,.4)*perc(0,.01)*.08`, { Broken: 0.5 }, { voices: 14 }),
  'Nightmare strings': S('Murk', `
    s = saw(f*(1+lfo(6.5+rand(0,1.5),phase=-1)*.012*Fear), voices=6, detune=30+Fear*50, spread=1)
    out = hp(bp(s, 900+Bright*2500,.1)+s*.3,200)*adsr(.5,.5,1,.7)*(1-Fear*.35+lfo(11,phase=-1)*Fear*.35)`, { Fear: 0.4, Bright: 0.4 }, { voices: 10 }),
  'Abyss': S('Murk', `
    s = grind(f/2, .5+Grit*1.3) + sine(f/2)*.6 + saw(f*(1+lfo(.23)*.002), voices=3, detune=11, spread=1)*.3
    out = lp4(s,110+Open*1500*(.6+lfo(.07,phase=-1)*.4),.25)*adsr(.8,1,1,2)`, { Grit: 0.4, Open: 0.35 }, { voices: 4 }),
  'Ghost': S('Murk', `
    vib = 1 + lfo(4.9)*.009*Shiver*min(1,t*1.5)
    s = sine(f*vib) + sine(f*vib*2)*.12 + bp(noise(stereo=1), f*2, .93)*Air*1.6
    out = s*adsr(.14,.4,.8,.5)`, { Air: 0.4, Shiver: 0.5 }, { mono: true, glide: 0.16 }),

  // ── wind and brass ──
  'Flute': S('Wind', `
    vib = 1+lfo(5)*.006*Vibrato*min(1,t*1.5)
    env = adsr(.05,.15,.85,.1)
    s = wave(f*vib, partials='1 .32 .14 .04 .02')
    out = (s + bp(noise(),f*2.2,.6)*(.15+perc(.01,.12)*.6)*Breath)*env*(1+lfo(5)*.12*Vibrato)`, { Breath: 0.5, Vibrato: 0.5 }, { mono: true, glide: 0.03 }),
  'Brass section': S('Wind', `
    env = adsr(.03+Attack*.2,.25,.8,.12)
    s = saw(f*(1-perc(0,.06)*.012), voices=4, detune=11, spread=.7)
    out = lp4(s, 250+f+env*env*(700+Bright*6000)*(.4+vel*.8),.14)*env`, { Attack: 0.15, Bright: 0.45 }, { voices: 10 }),
  'Reed': S('Wind', `
    vib = 1+lfo(5.2)*.007*min(1,t*1.5)
    env = adsr(.03,.15,.85,.1)
    s = pulse(f*vib,.28)+saw(f*vib)*.4
    out = lp(peak(peak(s,650,.4,6),1500,.4,5)+bp(noise(),2500,.3)*.1*Breath,1500+vel*2600+Bright*3000,.1)*env`, { Breath: 0.4, Bright: 0.4 }, { mono: true, glide: 0.04 }),

  // ── movement and texture ──
  'Riser': S('Effect', `
    x = min(1, t/(1+Length*15))
    n = noise(stereo=1)
    out = (bp(n, 300+x*x*7500,.6)*1.4 + saw(110*(1+x*3), voices=5, detune=25)*.18*Tone)*x*x*adsr(.01,.1,1,.05)`, { Length: 0.45, Tone: 0.4 }, { voices: 2, note: 'C3' }),
  'Downlifter': S('Effect', `
    d = 1+Length*7
    env = perc(.002,d)
    out = lp(noise(stereo=1), 80+env*7000,.3)*env`, { Length: 0.4 }, { voices: 2, note: 'C3' }),
  'Impact': S('Effect', `
    boom = sine(34+70*perc(0,.35))*perc(0,2+Length*4)
    crack = lp(noise(stereo=1),200+perc(0,.5)*5000)*perc(0,1.2)
    out = drive(boom*1.3+crack*.5,2)`, { Length: 0.4 }, { voices: 2, note: 'C3' }),
  'Rain': S('Effect', `
    n = noise(stereo=1)
    drops = modes(dust(24), 2400, ratios='1 1.37 1.9', decays='.02 .03 .02', gains='1 .8 .5')
    out = (hp(lp(n,5200),700)*.16 + drops*.5)*adsr(.8,1,1,1.5)`, {}, { voices: 2, note: 'C3' }),
  'Wind': S('Effect', `
    g = uni(lfo(.17,shape='smooth'))
    out = bp(pink(stereo=1), 280+g*900,.8)*(.3+g)*adsr(1.5,1,1,2)`, {}, { voices: 2, note: 'C3' }),

  // ── single drums ──
  'Deep kick': S('Drum', `
    p = 43+Tune*16 + 150*perc(0,.09) + 420*perc(0,.012)
    body = sine(p)*perc(.0004,.3+Length*.55)
    out = drive(body,1.3+Drive*5) + hp(noise(),2500)*perc(0,.007)*Click*.35`, { Tune: 0.4, Length: 0.45, Drive: 0.3, Click: 0.35 }, { voices: 2, note: 'C2' }),
  'Punch kick': S('Drum', `
    p = 48+Tune*18 + 230*perc(0,.07) + 900*perc(0,.01)
    body = sine(p)*points('0 1 .06 1 .16 .45 .3 .12 .42 0')
    out = clip(drive(body,1.5+Drive*6),1.1) + bp(noise(),4200,.3)*perc(0,.009)*Click*.6`, { Tune: 0.4, Drive: 0.4, Click: 0.5 }, { voices: 2, note: 'C2' }),
  '808 kick': S('Drum', `
    p = 41+Tune*16 + 90*perc(0,.05)
    out = drive(sine(p)*perc(.001,.7+Length*2.4),1.2+Drive*4) + click()*.25`, { Tune: 0.4, Length: 0.4, Drive: 0.2 }, { voices: 1, note: 'C2' }),
  'Hard kick': S('Drum', `
    p = 46+Tune*14 + 320*perc(0,.11) + 1400*perc(0,.02)
    body = sine(p)*points('0 1 .1 1 .28 .5 .5 0')
    out = lp(drive(clip(body,3+Drive*9),2),5200) + hp(noise(),3000)*perc(0,.01)*.4`, { Tune: 0.4, Drive: 0.6 }, { voices: 1, note: 'C2' }),
  'Room kick': S('Drum', `
    hit = click()*.8 + lp(noise(),1800)*perc(0,.008)*.12
    skin = modes(hit, 58+Tune*14, ratios='1 1.6 2.3 3.1', decays='.32 .16 .09 .05', gains='1 .4 .25 .18')
    out = drive(skin+sine(56+Tune*14+90*perc(0,.03))*perc(0,.28)*.9,1.4) + bp(noise(),3400,.3)*perc(0,.012)*.3*Beater + lp(noise(),500)*perc(0,.18)*.1`, { Tune: 0.4, Beater: 0.5 }, { voices: 2, note: 'C2' }),
  'Snare': S('Drum', `
    body = sine(178+Tune*60+90*perc(0,.02))*perc(0,.16) + sine(331+Tune*90)*perc(0,.09)*.6
    wire = hp(bp(noise(),3400,.1)+noise()*.35,900)*perc(.0005,.14+Length*.35)
    out = drive(body*.9 + wire*(.4+Snap),1.5)`, { Tune: 0.4, Snap: 0.5, Length: 0.35 }, { voices: 3 }),
  'Room snare': S('Drum', `
    hit = click()*.7 + noise()*perc(0,.006)*.15
    skin = modes(hit, 188+Tune*50, ratios='1 1.53 1.98 2.6 3.4', decays='.16 .13 .1 .08 .06', gains='1 .7 .5 .35 .25')
    wire = hp(noise(stereo=1),1300)*perc(.001,.2+Length*.25)*.55*Snap
    out = drive(skin + wire + lp(hp(noise(stereo=1),300),2600)*perc(.004,.22)*.18,1.6)`, { Tune: 0.4, Snap: 0.5, Length: 0.35 }, { voices: 3 }),
  'Brush': S('Drum', `out = bp(noise(stereo=1),2600+Tone*2500,.15)*perc(.018,.17+Length*.3)`, { Tone: 0.4, Length: 0.3 }, { voices: 3 }),
  '808 snare': S('Drum', `
    out = sine(182)*perc(0,.17)*.7 + sine(332)*perc(0,.1)*.45 + hp(noise(),1100)*perc(0,.12+Snap*.22)*.5`, { Snap: 0.5 }, { voices: 3 }),
  'Clap': S('Drum', `
    env = points('0 0 .001 1 .009 .12 .0105 1 .019 .12 .0205 1 .03 .2 .0315 1 .06 .32 .11 .12 .22 .03 .34 0')
    n = noise(stereo=1)
    out = drive(bp(n,1150+Tone*700,.32)*1.6*env + hp(n,2500)*env*.18,1.5)`, { Tone: 0.4 }, { voices: 3 }),
  'Rim': S('Drum', `out = modes(click(), 820+Tune*500, ratios='1 1.71 2.6', decays='.05 .035 .02', gains='1 .8 .5') + hp(noise(),3000)*perc(0,.008)*.25`, { Tune: 0.4 }, { voices: 3 }),
  'Closed hat': S('Drum', `
    m = (${METAL})*(.8+Tune*.5)
    out = hp4(hp(m,5200)*.35 + noise()*.55, 6200+Tune*3500,.15)*perc(.0004,.035+Length*.16)`, { Tune: 0.4, Length: 0.25 }, { voices: 2, choke: 'hat' }),
  'Open hat': S('Drum', `
    m = ${METAL}
    out = hp4(hp(m,5000)*.35 + noise()*.55, 6000+Tune*3500,.15)*perc(.0006,.35+Length*.8)`, { Tune: 0.4, Length: 0.35 }, { voices: 2, choke: 'hat' }),
  'Real hat': S('Drum', `
    m = square(317)+square(465)+square(611)+square(822)+square(1033)+square(1310)
    s = bp(m,7800,.25)*.3 + hp(noise(),7500)*.5
    out = (s + bp(noise(),4300,.6)*.25*perc(0,.02))*perc(.0006,.045+Length*.5)*(.6+vel*.4)`, { Length: 0.12 }, { voices: 2, choke: 'hat' }),
  'Shaker': S('Drum', `out = bp(noise(),6400+Tone*3500,.35)*points('0 0 .022 .7 .034 1 .055 .28 .1 0')`, { Tone: 0.4 }, { voices: 3 }),
  'Tambourine': S('Drum', `out = modes(noise()*perc(.002,.09), 5200, ratios='1 1.21 1.43 1.77', decays='.09 .08 .07 .06', gains='.03 .03 .025 .02') + hp(noise(),8000)*perc(.001,.12)*.25`, {}, { voices: 3 }),
  'Ride': S('Drum', `
    m = square(411)+square(587)+square(743)+square(1101)+square(1423)+square(1789)
    out = (bp(m,5200,.2)*.25+hp(noise(),8500)*.18)*perc(.001,1.5) + modes(click(),2960,ratios='1 1.48 2.1',decays='.5 .35 .2',gains='.3 .2 .15')`, {}, { voices: 3 }),
  'Crash': S('Drum', `
    m = square(338)+square(507)+square(692)+square(1013)+square(1377)+square(1801)
    out = (hp(m,3800)*.2+hp(noise(stereo=1),4200)*.6)*perc(.002,1.6+Length*2.4)`, { Length: 0.4 }, { voices: 2 }),
  'Tom': S('Drum', `
    p = 90+Tune*150
    out = drive(sine(p*(1+.7*perc(0,.06)))*perc(0,.45) + sine(p*1.6)*perc(0,.14)*.3 + lp(noise(),1500)*perc(0,.03)*.25,1.5)`, { Tune: 0.4 }, { voices: 3 }),
  'Conga': S('Drum', `
    p = 190+Tune*220
    out = modes(click()+noise()*perc(0,.005)*.1, p, ratios='1 1.55 2.2 2.9', decays='.22 .1 .06 .04', gains='1 .35 .3 .2') + bp(noise(),1700,.4)*perc(0,.01)*.35`, { Tune: 0.4 }, { voices: 3 }),
  'Cowbell': S('Drum', `out = bp(square(545)+square(815),1500,.35)*(perc(0,.03)*.6+perc(0,.32)*.5)`, {}, { voices: 2 }),
  'Wood block': S('Drum', `out = modes(click(), 900+Tune*900, ratios='1 1.62 2.7', decays='.07 .05 .02', gains='1 .5 .3')`, { Tune: 0.4 }, { voices: 3 }),
  'Dark kick': S('Drum', `
    p = 46+Tune*14 + 80*perc(0,.1) + 280*perc(0,.025)
    env = slew(clamp((.15+Tail*.28-t)/.05, 0, 1), .004)*(1.05-t*1.2)
    body = sine(p)*env
    grit = drive(body + .1*env, 2.5+Dirt*9)
    crunch = lp(drive(hp(grit,120), 2.5+Dirt*6), 2400+Dirt*3200)
    out = clip(drive(body,1.8)*.95 + crunch*(.15+Dirt*.55)*env + hp(noise(),2600)*perc(0,.007)*.5, 1.15)`, { Tune: 0.1, Dirt: 0.5, Tail: 0.3 }, { voices: 2, note: 'C2' }),
  'Buried kick': S('Drum', `
    body = sine(44+Tune*14+70*perc(0,.06))*perc(.001,.35+Length*.5)
    thump = lp(noise(),300)*perc(0,.05)*.6
    out = lp(drive(body+thump, 2+Dirt*5), 260+Dirt*1200,.1)`, { Tune: 0.2, Length: 0.4, Dirt: 0.4 }, { voices: 2, note: 'C2' }),
  'Ash snare': S('Drum', `
    n = noise(stereo=1)
    s = lp(hp(n,350),4200)*perc(.0005,.12+Length*.35) + sine(158+50*perc(0,.02))*perc(0,.09)*.7
    out = crush(drive(s, 2+Dirt*7), 10-Dirt*4, 1+Dirt*2.5)`, { Length: 0.35, Dirt: 0.4 }, { voices: 3 }),
  'Vault snare': S('Drum', `
    n = noise(stereo=1)
    hit = bp(n,1500,.1)*perc(0,.07) + sine(190+110*perc(0,.018))*perc(0,.12)*.9
    room = lp(hp(n,500),3800)*points('0 0 .004 .45 .16 .3 .2 .02 .26 0')
    out = drive(hit+room*Room*1.6,2.4)`, { Room: 0.6 }, { voices: 3 }),
  'Dark clap': S('Drum', `
    env = points('0 0 .001 1 .008 .2 .0095 1 .02 .25 .0215 1 .05 .3 .12 .07 .2 0')
    n = noise(stereo=1)
    out = bp(n, 1500+Tone*1400, .15)*env*1.4 + hp(n,5000)*env*.25`, { Tone: 0.4 }, { voices: 3 }),
  'Soft hat': S('Drum', `out = hp4(noise(), 7600+Tone*2500, .1)*perc(.0005,.028+Length*.14)`, { Tone: 0.4, Length: 0.2 }, { voices: 2, choke: 'hat' }),
  'Airy open hat': S('Drum', `out = hp4(noise(stereo=1), 6400+Tone*2500, .1)*points('0 0 .002 1 .07 .55 .16 .12 .22 0')`, { Tone: 0.4 }, { voices: 2, choke: 'hat' }),
  'Tape hat': S('Drum', `out = crush(bp(noise(),5200+Tone*2600,.3)*perc(.0008,.04+Length*.2),6,3)`, { Tone: 0.4, Length: 0.2 }, { voices: 2, choke: 'hat' }),
  'Breath': S('Drum', `
    n = noise(stereo=1)
    out = (bp(n,900+Tone*1300,.55)+bp(n,2700+Tone*1500,.5)*.6)*points('0 0 .05 .8 .09 1 .2 .3 .34 0')`, { Tone: 0.4 }, { voices: 3 }),
  'Body hit': S('Drum', `out = drive(sine(62+Tune*60+60*perc(0,.03))*perc(.001,.22) + lp(noise(),650)*perc(0,.045)*.8, 2)`, { Tune: 0.3 }, { voices: 3 }),
  'Wash': S('Drum', `out = lp(hp(noise(stereo=1),2200), 2200+perc(0,1.6)*9000)*perc(.002,1.4+Length*2.6)`, { Length: 0.4 }, { voices: 2 }),
  'Glitch': S('Drum', `out = crush(sine(300+rand(0,3000), sine(rand(80,900))*8)*perc(0,.02+rand(0,.06)), 5, 3)`, {}, { voices: 3 }),
};

const kit = (o) => ({ group: 'Kit', kit: o });
Object.assign(SOUNDS, {
  'House kit': kit({ kick: { use: 'Punch kick' }, clap: { use: 'Clap', vol: -5 }, snare: { use: 'Snare', vol: -6 }, hat: { use: 'Closed hat', vol: -13, pan: 0.12 }, openhat: { use: 'Open hat', vol: -13, pan: 0.12 }, shaker: { use: 'Shaker', vol: -15, pan: -0.3 }, rim: { use: 'Rim', vol: -11, pan: -0.2 }, conga: { use: 'Conga', vol: -10, pan: 0.3 }, tom: { use: 'Tom', vol: -8 }, crash: { use: 'Crash', vol: -13 }, ride: { use: 'Ride', vol: -15, pan: 0.25 } }),
  'Deep kit': kit({ kick: { use: 'Deep kick' }, clap: { use: 'Clap', vol: -8, knobs: { Tone: 0.25 } }, snare: { use: 'Brush', vol: -8 }, hat: { use: 'Closed hat', vol: -15, pan: 0.15, knobs: { Length: 0.12, Tune: 0.6 } }, openhat: { use: 'Open hat', vol: -16, pan: 0.15, knobs: { Length: 0.15 } }, shaker: { use: 'Shaker', vol: -16, pan: -0.35 }, rim: { use: 'Rim', vol: -12, pan: -0.25 }, conga: { use: 'Conga', vol: -11, pan: 0.35 }, block: { use: 'Wood block', vol: -14, pan: 0.4 }, crash: { use: 'Crash', vol: -15 } }),
  '808 kit': kit({ kick: { use: '808 kick' }, snare: { use: '808 snare', vol: -4 }, clap: { use: 'Clap', vol: -5 }, hat: { use: 'Closed hat', vol: -12 }, openhat: { use: 'Open hat', vol: -13 }, rim: { use: 'Rim', vol: -9 }, cowbell: { use: 'Cowbell', vol: -11, pan: 0.2 }, tom: { use: 'Tom', vol: -7 }, conga: { use: 'Conga', vol: -9, pan: -0.25 }, crash: { use: 'Crash', vol: -14 }, glitch: { use: 'Glitch', vol: -14, pan: 0.3 } }),
  'Room kit': kit({ kick: { use: 'Room kick' }, snare: { use: 'Room snare', vol: -3 }, ghost: { use: 'Room snare', vol: -13, knobs: { Snap: 0.3, Length: 0.1 } }, rim: { use: 'Rim', vol: -8 }, hat: { use: 'Real hat', vol: -12, pan: 0.25 }, openhat: { use: 'Real hat', vol: -13, pan: 0.25, knobs: { Length: 0.8 } }, ride: { use: 'Ride', vol: -13, pan: -0.3 }, crash: { use: 'Crash', vol: -12, pan: -0.2 }, tom: { use: 'Tom', vol: -5, pan: 0.15 }, lowtom: { use: 'Tom', vol: -5, pan: -0.25, knobs: { Tune: 0.05 } }, tambourine: { use: 'Tambourine', vol: -13, pan: -0.35 } }),
  'Dusty kit': kit({ kick: { use: 'Room kick', knobs: { Tune: 0.2, Beater: 0.2 } }, snare: { use: 'Room snare', vol: -4, knobs: { Snap: 0.35, Tune: 0.2 } }, rim: { use: 'Rim', vol: -9, knobs: { Tune: 0.2 } }, hat: { use: 'Real hat', vol: -14, pan: 0.2, knobs: { Length: 0.06 } }, openhat: { use: 'Real hat', vol: -16, pan: 0.2, knobs: { Length: 0.5 } }, shaker: { use: 'Shaker', vol: -16, pan: -0.3, knobs: { Tone: 0.2 } }, brush: { use: 'Brush', vol: -11 } }),
  'Fog kit': kit({ kick: { use: 'Buried kick' }, snare: { use: 'Ash snare', vol: -4 }, ghost: { use: 'Ash snare', vol: -15, knobs: { Length: 0.1 } }, clap: { use: 'Dark clap', vol: -6 }, hat: { use: 'Tape hat', vol: -12, pan: 0.15 }, openhat: { use: 'Tape hat', vol: -13, pan: 0.15, knobs: { Length: 0.9 } }, breath: { use: 'Breath', vol: -13, pan: -0.25 }, body: { use: 'Body hit', vol: -7 }, wash: { use: 'Wash', vol: -11 }, shaker: { use: 'Shaker', vol: -16, pan: -0.3, knobs: { Tone: 0.1 } } }),
  'Night kit': kit({ kick: { use: 'Dark kick' }, snare: { use: 'Vault snare', vol: -4 }, ghost: { use: 'Vault snare', vol: -16, knobs: { Room: 0.1 } }, clap: { use: 'Dark clap', vol: -4 }, hat: { use: 'Soft hat', vol: -12, pan: 0.12 }, openhat: { use: 'Airy open hat', vol: -12 }, breath: { use: 'Breath', vol: -14, pan: -0.25 }, body: { use: 'Body hit', vol: -7 }, wash: { use: 'Wash', vol: -9 }, shaker: { use: 'Shaker', vol: -14, pan: -0.3 }, glitch: { use: 'Glitch', vol: -16, pan: 0.35 } }),
  'Techno kit': kit({ kick: { use: 'Hard kick' }, clap: { use: 'Clap', vol: -7 }, snare: { use: 'Snare', vol: -8 }, hat: { use: 'Closed hat', vol: -13, knobs: { Tune: 0.7 } }, openhat: { use: 'Open hat', vol: -12 }, ride: { use: 'Ride', vol: -14 }, rim: { use: 'Rim', vol: -11 }, tom: { use: 'Tom', vol: -8, knobs: { Tune: 0.1 } }, glitch: { use: 'Glitch', vol: -13, pan: 0.3 }, crash: { use: 'Crash', vol: -13 } }),
});

export function soundDocs() {
  const g = {};
  for (const [n, s] of Object.entries(SOUNDS)) (g[s.group] ||= []).push(s.kit ? `${n} [${Object.keys(s.kit).join(' ')}]` : `${n}${Object.keys(s.knobs).length ? ` (${Object.keys(s.knobs).join(', ')})` : ''}`);
  return Object.entries(g).map(([k, v]) => `${k}: ${v.join('; ')}`).join('\n');
}
