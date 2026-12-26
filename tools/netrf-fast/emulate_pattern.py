import re,sys
src=open(__file__.replace('emulate_pattern','emulate')).read()
a,b=src.split("# ---- the host's side")
a=a.replace("u.emu_start(sym['rx_mode']|1,0x1fff4)","poll()")
a=a.replace("try: poll()","""def poll():
    global t,q
    u.mem_write(sym['streaming'],b'\\1'); w32(sym['stream_limit'],1000)
    for _ in range(4000):
        t+=2e-5
        while q and t>=q[0][0]:
            _,addr,n,cb,ud=q.pop(0); delivered.append(bytes(u.mem_read(addr,n))); u.mem_write(sym['iq_busy']+ud,b'\\0')
        u.reg_write(UC_ARM_REG_LR,0x1fff5); u.emu_start(sym['netrf_net_poll']|1,0x1fff4)
        if not q and not u.mem_read(sym['streaming'],1)[0]: break
try: poll()""")
exec(a)
seq=0
for b in delivered:
    nd=struct.unpack('<H',b[10:12])[0]; nl=struct.unpack('<H',b[nd+4:nd+6])[0]
    for i in range((nl-12)//4):
        o,n=struct.unpack('<HH',b[nd+8+4*i:nd+12+4*i]); f=b[o:o+n]; assert f[42:46]==b'NRD0'
        assert struct.unpack('>H',f[38:40])[0]==n-34 and struct.unpack('>I',f[46:50])[0]==seq
        assert f[50:]==bytes((seq+k)&255 for k in range(n-50)),seq; seq+=1
print('pattern stream:',seq,'packets of',n-50,'bytes, all as they should be,',maxq,'blocks queued')
assert seq==1000
