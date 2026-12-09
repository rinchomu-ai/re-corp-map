# 建物名から開発会社（developer）を推定する。出典なし＝点検用。検索の前にこれで除く。
# 出力: data/focus/pending/tall-inferred.json（23区全体）。ルールを足したら再実行する。
import json,re,sys
sys.stdout.reconfigure(encoding='utf-8')
P='data/focus/pending/'
# (正規表現, 会社名)  先頭一致。社名そのものが建物名の先頭に来るものだけ。
CO=['住友不動産','三井不動産','三菱地所','東急不動産','野村不動産','森ビル','ヒューリック','東京建物','大和ハウス','積水ハウス','日本生命','第一生命','明治安田','住友生命','東京海上','損保ジャパン','みずほ','三菱UFJ','三井住友','りそな','パナソニック','ソニー','トヨタ','日産','日立','東芝','富士通','KDDI','ソフトバンク','楽天','リクルート','セコム','ロッテ','カシオ','NEC','JR東日本','東京メトロ','小田急','京王','東武','西武','京成','相鉄','東急','阪急','ホテルオークラ','帝国ホテル','東横INN','東横イン','ドーミーイン']
FIX={'JR東日本':'東日本旅客鉄道','東横INN':'東横イン','ドーミーイン':'共立メンテナンス','ロッテ':'ロッテ','東急':'東急'}
RULES=[(r'^'+re.escape(c),FIX.get(c,c)) for c in CO]
RULES+=[(r'^(NTT|ＮＴＴ)(?!ドコモ)','NTT'),(r'^(NTT|ＮＴＴ)?ドコモ','NTTドコモ'),(r'^アパホテル','アパ'),(r'^伊勢丹','三越伊勢丹'),(r'^(丸井|中野マルイ)','丸井グループ'),(r'^東京都庁','東京都'),(r'^都営|^都立|警視庁|警察署','東京都'),(r'^(区立|区営)','(区）'),
 (r'^シティタワー','住友不動産'),(r'^Brillia|^ブリリア','東京建物'),(r'^プラウド','野村不動産'),(r'^ザ・?パークハウス','三菱地所レジデンス'),(r'^ザ・?パークハビオ','三菱地所レジデンス'),(r'^ライオンズ','大京'),(r'^レジディア','伊藤忠アーバンコミュニティ'),(r'^プレミスト','大和ハウス工業'),(r'^日土地','日本土地建物'),(r'^セコム','セコム')]
UNI=re.compile(r'^(.{2,8}大学)(?!.*が入る)')
bl=json.load(open(P+'tall-backlog.json',encoding='utf-8'))['items']
gaps={b['cid']:b for b in json.load(open(P+'tall-23ku-gaps.json',encoding='utf-8'))['buildings']}
out={}
for b in gaps.values():
    n=b['name']
    if not n or 'developer' not in b['missing'] or re.search(r'が入る建物$',n): continue
    co=None
    for p,c in RULES:
        if re.search(p,n): co=c;break
    if not co:
        m=UNI.match(n)
        if m: co=m.group(1)
    if co and co!='(区）':
        out[b['cid']]={'name':n,'ward':b['ward'],'relations':[{'role':'developer','company':co,'source_url':None,'note':'【推定】建物名から。出典なし・要確認'}]}
json.dump(out,open(P+'tall-inferred.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(len(out))
