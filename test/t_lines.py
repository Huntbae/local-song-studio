import json,sys
NN=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']
for sid in sys.argv[1:]:
    sc=json.load(open(f'test/exp_{sid}.json')); bt=16
    tempo=sc.get('tempo',120); 
    notes=sc['notes']
    multi=[n['l'] for n in notes if n.get('l') and len(n['l'])>1]
    print(sid,'bpm',tempo,'여러 음절:',len(multi),'| 가사 있는 음표',sum(1 for n in notes if n.get('l')),'/',len(notes))
    # 마디별 가사
    bars={}
    for n in notes:
        if n.get('l'): bars.setdefault(n['t']//bt+1,[]).append(n['l'])
    print('  '+' | '.join(f"{b}:{''.join(v)}" for b,v in sorted(bars.items())))
