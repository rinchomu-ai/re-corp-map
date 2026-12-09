# 高さ50m以上の未取得リストを作り直す。入力: data/focus/pending/tall-23ku-gaps.json と tall-*.json（調査結果）
# 出力: data/focus/pending/tall-backlog.json （status: unsearched / not_found / generic_name / no_name）
import json,glob,re,sys
sys.stdout.reconfigure(encoding='utf-8')
P='data/focus/pending/'
ROLES={'general_contractor','developer'}
gaps=json.load(open(P+'tall-23ku-gaps.json',encoding='utf-8'))['buildings']
done={}
for f in glob.glob(P+'tall-[abc].json'):
    for k,v in json.load(open(f,encoding='utf-8')).items(): done[k]=v
inf={}
for f in ('tall-inferred.json','tall-c-inferred.json'):
    try: inf.update(json.load(open(P+f,encoding='utf-8')))
    except FileNotFoundError: pass
GEN=re.compile(r'(が入る建物$|^[A-ZＡ-Ｚa-z]棟$|^\d+号(館|棟)$|^Example$|アパート|住宅.?\d*号棟|^[ＡＢ]館)')
out=[];cnt={}
for b in gaps:
    need=[r for r in b['missing'] if r in ROLES]
    if not need: continue
    if b['cid'] in done:
        unk=[r for r in done[b['cid']].get('unknown',[]) if r in ROLES]
        if not unk: continue
        st,need='not_found',unk
    elif not b['name']: st='no_name'
    elif GEN.search(b['name']): st='generic_name'
    else: st='unsearched'
    inferred=False
    if b['cid'] in inf and 'developer' in need:
        need=[r for r in need if r!='developer']; inferred=True   # 開発会社は名前から推定済み（点検用ファイルにある）
        if not need: st='inferred_only'
    cnt[st]=cnt.get(st,0)+1
    out.append({k:b[k] for k in ('cid','name','ward','town','height','lng','lat')}|{'need':need,'status':st,'developer_inferred':inferred})
json.dump({'summary':cnt,'items':out},open(P+'tall-backlog.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(cnt,len(out))
