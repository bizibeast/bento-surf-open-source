#!/usr/bin/env python3
"""Render a Bento video manifest locally. No network, shell, arbitrary code or overwrite."""
import argparse, json, math, pathlib, subprocess, tempfile, textwrap, re

def run(args):
    subprocess.run(args, check=True, timeout=600, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)

def number(value):
    if not isinstance(value,(int,float)) or isinstance(value,bool) or not math.isfinite(value):
        raise ValueError('Expected a finite timestamp')
    return float(value)

def render(manifest, source, out):
    project=manifest['project']; doc=project['document']
    if doc.get('kind')!='video' or doc.get('schemaVersion')!=1: raise ValueError('A video project is required')
    source=pathlib.Path(source).resolve(strict=True)
    if source.stat().st_size>256*1024*1024: raise ValueError('Source exceeds 256 MB')
    probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_format','-show_streams','-of','json',str(source)],timeout=30))
    duration=number(float(probe['format']['duration']))
    if duration<=0 or duration>3600: raise ValueError('Unsupported source duration')
    video=next((s for s in probe['streams'] if s['codec_type']=='video'),None)
    if not video: raise ValueError('Source has no video')
    clips=doc.get('clips',[])
    if not 1<=len(clips)<=24: raise ValueError('Use 1–24 cuts')
    for c in clips:
        a,b=number(c['start']),number(c['end'])
        if a<0 or b-a<0.1 or b>duration+0.01: raise ValueError('Invalid source cut')
    total=sum(c['end']-c['start'] for c in clips)
    if total>300: raise ValueError('Finished video exceeds 5 minutes')
    captions=doc.get('captions',[])
    if len(captions)>80: raise ValueError('Too many captions')
    previous=0
    for c in captions:
        a,b=number(c['start']),number(c['end'])
        if a<previous or b<=a or b>total+0.01 or not isinstance(c['text'],str) or not 1<=len(c['text'])<=120: raise ValueError('Invalid caption')
        previous=b
    fmt=doc.get('format','original')
    if fmt not in ('original','portrait','landscape','square'): raise ValueError('Unknown format')
    w,h={'portrait':(720,1280),'landscape':(1280,720),'square':(1080,1080)}.get(fmt,(min(int(video['width']),1920),min(int(video['height']),1920)))
    if fmt=='original':
        scale=min(1,1920/int(video['width']),1920/int(video['height']))
        w,h=int(int(video['width'])*scale)//2*2,int(int(video['height'])*scale)//2*2
    out=pathlib.Path(out).resolve();out.mkdir(parents=True,exist_ok=True)
    destination=out/'video.mp4'
    if destination.exists(): raise ValueError('Output already exists; choose a new folder')
    style=doc.get('style',{})
    for key in ('background','foreground'):
        if not isinstance(style.get(key),str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',style[key]): raise ValueError('Use six-digit caption colors')
    caption_background='0x'+style['background'][1:]
    caption_foreground='0x'+style['foreground'][1:]
    caption_font='DejaVu Serif' if style.get('typography')=='editorial' else 'DejaVu Sans'
    has_audio=any(s['codec_type']=='audio' for s in probe['streams']) and not doc.get('muted',False)
    if not isinstance(doc.get('muted',False),bool): raise ValueError('Mute must be a boolean')
    # Decode and encode once. Concatenating separately encoded AAC clips adds priming
    # samples at every cut and gradually desynchronizes speech from the video.
    with tempfile.TemporaryDirectory(prefix='bento-render-') as tmp:
        tmp=pathlib.Path(tmp); filters=[]; n=len(clips)
        if n>1:
            filters.append('[0:v:0]split='+str(n)+''.join(f'[vs{i}]' for i in range(n)))
            if has_audio: filters.append('[0:a:0]asplit='+str(n)+''.join(f'[as{i}]' for i in range(n)))
        for i,c in enumerate(clips):
            length=c['end']-c['start']
            vi=f'vs{i}' if n>1 else '0:v:0'
            filters.append(f'[{vi}]trim=start={c["start"]}:end={c["end"]},setpts=PTS-STARTPTS,scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1,fps=30[v{i}]')
            if has_audio:
                ai=f'as{i}' if n>1 else '0:a:0'
                filters.append(f'[{ai}]atrim=start={c["start"]}:end={c["end"]},asetpts=PTS-STARTPTS,aresample=48000,apad,atrim=duration={length}[a{i}]')
        parts=''.join(f'[v{i}]'+(f'[a{i}]' if has_audio else '') for i in range(n))
        filters.append(parts+f'concat=n={n}:v=1:a={1 if has_audio else 0}[joined]'+('[audio]' if has_audio else ''))
        overlays=[]
        font=max(20,int(w*.045))
        for i,c in enumerate(captions):
            text=tmp/f'caption-{i}.txt'
            text.write_text('\n'.join(textwrap.wrap(c['text'],width=max(8,int(w*.85/(font*.6))))),encoding='utf-8')
            # Generated paths only. Caption content is never interpolated into filters.
            overlays.append(f"drawtext=textfile={text}:expansion=none:font='{caption_font}':fontcolor={caption_foreground}:fontsize={font}:line_spacing=8:box=1:boxcolor={caption_background}@0.92:boxborderw=12:x=(w-text_w)/2:y=h*0.82-text_h/2:enable='gte(t,{c['start']})*lt(t,{c['end']})'")
        filters.append('[joined]'+(','.join(overlays) if overlays else 'null')+'[video]')
        command=['ffmpeg','-hide_banner','-loglevel','error','-nostdin','-i',str(source),'-filter_complex',';'.join(filters),'-map','[video]','-c:v','libx264','-preset','veryfast','-crf','21','-pix_fmt','yuv420p']
        command+=['-map','[audio]','-c:a','aac','-b:a','128k'] if has_audio else ['-an']
        try: run(command+['-t',str(total),'-movflags','+faststart',str(destination)])
        except Exception:
            destination.unlink(missing_ok=True)
            raise
    if destination.stat().st_size>256*1024*1024:
        destination.unlink();raise ValueError('Output exceeds 256 MB; shorten the edit')
    receipt={'projectId':project['id'],'revision':project['revision'],'file':'video.mp4','selectedDuration':total,'width':w,'height':h,'audio':has_audio}
    (out/'receipt.json').write_text(json.dumps(receipt,indent=2))
    return receipt

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('manifest');p.add_argument('--source',required=True);p.add_argument('--out',required=True);a=p.parse_args()
    print(json.dumps(render(json.loads(pathlib.Path(a.manifest).read_text()),a.source,a.out)))
