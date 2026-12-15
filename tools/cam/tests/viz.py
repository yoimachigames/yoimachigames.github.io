import sys, json, cv2, numpy as np
d=sys.argv[1]; names=sys.argv[2:]
tiles=[]
meta={m['name']:m for m in json.load(open(d+'/meta.json'))}
for n in names:
    m=meta[n]; w,h=m['s']
    im=np.fromfile(f'{d}/{n}.s.rgba',np.uint8).reshape(h,w,4)[:,:,:3][:,:,::-1].copy()
    j=json.load(open(f'{d}/dbg_{n}.json'))
    cv2.polylines(im,[np.int32(j['truth'])],True,(0,255,0),2)
    if j['result']: cv2.polylines(im,[np.int32(j['result']['quad'])],True,(0,0,255),2)
    cv2.putText(im,n,(5,20),0,0.6,(0,255,255),2)
    im=cv2.resize(im,(300,400) if h>w else (400,300))
    tiles.append(np.pad(im,((0,400-im.shape[0]),(0,400-im.shape[1]),(0,0))))
rows=[np.hstack(tiles[i:i+5]+[np.zeros((400,400,3),np.uint8)]*(5-len(tiles[i:i+5]))) for i in range(0,len(tiles),5)]
cv2.imwrite(d+'/viz.jpg',np.vstack(rows))
