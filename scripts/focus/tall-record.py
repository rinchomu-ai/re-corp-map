# 検索結果を tall-c.json に追記する小道具。使い方: python tall-record.py  （標準入力にJSON: [{"name","role","company","url","note"}] と未確認 [{"name","need":[..]}]）
import json,sys
sys.stdout.reconfigure(encoding='utf-8'); sys.stdin.reconfigure(encoding='utf-8')
P='data/focus/pending/'
d=json.load(sys.stdin)
bl={b['name']:b for b in json.load(open(P+'tall-backlog.json',encoding='utf-8'))['items']}
t=json.load(open(P+'tall-c.json',encoding='utf-8'))
for x in d.get('found',[]):
    b=bl[x['name']];e=t.setdefault(b['cid'],{'name':b['name'],'relations':[],'unknown':[]})
    if x.get('year'): e['completed_year']=x['year']
    e['relations'].append({'role':x['role'],'company':x['company'],'source_url':x['url'],'note':x.get('note','')})
for x in d.get('notfound',[]):
    b=bl[x];e=t.setdefault(b['cid'],{'name':b['name'],'relations':[],'unknown':[]})
for e in t.values():
    have={r['role'] for r in e['relations']}
    for b in bl.values():
        if b['cid'] and b['name']==e['name']:
            e['unknown']=[r for r in set(e['unknown'])|set(b['need']) if r not in have and r in('general_contractor','developer')]
json.dump(t,open(P+'tall-c.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(len(t),sum(len(v['relations']) for v in t.values()))
