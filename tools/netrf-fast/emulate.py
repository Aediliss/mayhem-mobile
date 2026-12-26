"""python3 emulate.py firmware.elf payload samples/s bytes/s-of-the-link largest-block [passes]. Needs unicorn and arm-none-eabi binutils.
Runs the built firmware's real rx_mode in an emulated Cortex-M4: a sample source fills the ring as the M0 does, a DMA
follows the linked list, a USB host takes blocks at a set rate, and every block is parsed as a host would."""
import struct,subprocess,sys
from unicorn import *; from unicorn.arm_const import *
ELF,PAY,RATE,LINK,LIMIT=sys.argv[1],int(sys.argv[2]),float(sys.argv[3]),float(sys.argv[4]),int(sys.argv[5])
sym={}
for l in subprocess.check_output(['arm-none-eabi-nm',ELF],text=True).splitlines():
    p=l.split()
    if len(p)==3: sym[p[2]]=int(p[0],16)
subprocess.check_call(['arm-none-eabi-objcopy','-O','binary',ELF,'emulated.bin']); img=open('emulated.bin','rb').read()
u=Uc(UC_ARCH_ARM,UC_MODE_THUMB|UC_MODE_MCLASS)
u.mem_map(0,0x20000); u.mem_map(0x10000000,0x20000); u.mem_map(0x10080000,0x10000); u.mem_map(0x20000000,0x10000); u.mem_map(0x40000000,0x100000)
u.mem_write(0,img); u.mem_write(0x10000000,img)
u.mem_write(sym['_data'],img[sym['_data_loadaddr']:sym['_data_loadaddr']+sym['_edata']-sym['_data']])
r32=lambda a:struct.unpack('<I',u.mem_read(a,4))[0]; w32=lambda a,v:u.mem_write(a,struct.pack('<I',v&0xffffffff)); w16=lambda a,v:u.mem_write(a,struct.pack('<H',v))
M0=sym['m0_state']; COUNT,M4=M0+8,M0+12
u.mem_write(sym['data_alt'],b'\1'); u.mem_write(sym['link_up'],b'\1')
w16(sym['stream_port'],50123); w16(sym['stream_payload'],PAY&~3); w32(sym['stream_ip'],0x0a4d0002); w32(sym['ntb_in_limit'],LIMIT)
src=lambda i:((i>>2)*2654435761>>7)&0xffffffff     # one word of 'samples' for each position
made=0; frac=0.0; t=0.0; DT=2e-6; dma=None; q=[]; linkfree=0.0; out=[]; loops=0; N=int(sys.argv[6]) if len(sys.argv)>6 else 30000
seqaddr=None; delivered=[]; maxq=0
def ret(v=None):
    if v is not None: u.reg_write(UC_ARM_REG_R0,v)
    u.reg_write(UC_ARM_REG_PC,u.reg_read(UC_ARM_REG_LR))
def tick():
    global made,frac,t,dma,linkfree,loops
    loops+=1; t+=DT
    frac+=RATE*2*DT; free=0x8000-((r32(COUNT)-r32(M4))&0xffffffff)
    while frac>=32 and free>=32:
        a=made&0x7fff; u.mem_write(0x20008000+a,b''.join(struct.pack('<I',src(made+k)) for k in range(0,32,4)))
        made+=32; w32(COUNT,made); frac-=32; free-=32
    assert frac<64, 'the M0 had to stop'
    if dma and t>=dma[0]:
        for s,d,n in dma[1]: u.mem_write(d,bytes(u.mem_read(s,n)))
        w32(M4,r32(M4)+r32(sym['dma_pending'])); w32(sym['dma_pending'],0); dma=None
    while q and t>=q[0][0]:
        _,addr,n,cb,ud=q.pop(0); delivered.append(bytes(u.mem_read(addr,n)))
        if cb==sym['iq_complete']|1: u.mem_write(sym['iq_busy']+ud,b'\0')
    if loops>=N and not dma: w32(sym['transceiver_request']+4 if False else SEQ,99)
def hook(uc,a,size,_):
    global dma,linkfree,maxq
    n=H.get(a)
    if not n: return
    if n=='radio_update': tick(); ret()
    elif n=='netrf_take_rx_owner': ret(1)
    elif n=='gpdma_channel_enable':
        assert dma is None
        G=0x40002000+0x120; s,d,nx,c=r32(G),r32(G+4),r32(G+8),r32(G+12); l=[]
        while True:
            assert (c>>31)==(0 if nx else 1),'interrupt only at the end'; assert s%4==0 and d%4==0
            assert 0x20008000<=s and s+(c&0xfff)*4<=0x20010000 and 0x10010000<=d and d+(c&0xfff)*4<=0x10018000
            l.append((s,d,(c&0xfff)*4))
            if not nx: break
            s,d,nx,c=struct.unpack('<4I',u.mem_read(nx,16))
        assert sum(x[2] for x in l)==r32(sym['dma_pending'])
        dma=(t+sum(x[2] for x in l)/4*4/204e6,l); ret()
    elif n=='usb_transfer_schedule':
        R=[u.reg_read(x) for x in(UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3)]; ud=r32(u.reg_read(UC_ARM_REG_SP))
        assert not any(x[1]==R[0] for x in q),'a block sent twice'
        linkfree=max(linkfree,t)+R[1]/LINK; q.append((linkfree,R[0],R[1],R[2],ud)); maxq=max(maxq,len(q)); ret(0)
    else:
        if n=='m_end': uc.emu_stop()
        ret(sym['stub'] if n=='hackrf_ui' else 0)
sym['stub']=0x20006f00
w32(0x20006f40,0x1fff1)   # set_saturation: a return
u.mem_write(0x1fff0,b'\x70\x47')
H={sym[n]&~1:n for n in('radio_update','netrf_take_rx_owner','gpdma_channel_enable','usb_transfer_schedule','transceiver_startup','baseband_streaming_enable','hackrf_ui','netrf_poll','transceiver_shutdown')}
H|={k+0x10000000:v for k,v in H.items() if k<0x20000}
SEQ=sym['transceiver_request']+4
for k in H: u.hook_add(UC_HOOK_CODE,hook,begin=k,end=k+1)
u.reg_write(UC_ARM_REG_SP,0x10087fe0); u.reg_write(UC_ARM_REG_R0,r32(SEQ)); u.reg_write(UC_ARM_REG_LR,0x1fff5)
try: u.emu_start(sym['rx_mode']|1,0x1fff4)
except UcError as e: print('stopped',e,hex(u.reg_read(UC_ARM_REG_PC))); raise
# ---- the host's side
P=PAY&~3; seq=0; pos=0; short0=0; sizes=set(); got=0; per=set()
for k,b in enumerate(delivered):
    sig,hl,sn,bl,nd=struct.unpack('<IHHHH',b[:12]); assert sig==0x484D434E and hl==12 and sn==k&0xffff and bl==len(b)<=LIMIT and len(b)%512
    assert nd%4==0; s2,nl,nx=struct.unpack('<IHH',b[nd:nd+8]); assert s2==0x304D434E and nl%4==0 and nl>=16 and nx==0 and nd+nl<=bl
    e=[struct.unpack('<HH',b[nd+8+4*i:nd+12+4*i]) for i in range((nl-8)//4)]; assert e[-1]==(0,0); per.add(len(e)-1); last=12
    for o,n in e[:-1]:
        assert o%4==2 and o>=last and o+n<=nd and n<=1514; last=o+n; f=b[o:o+n]
        assert f[12:14]==b'\x08\0' and f[14]==0x45 and struct.unpack('>H',f[16:18])[0]==n-14
        c=sum(struct.unpack('>10H',f[14:34])); c=(c&0xffff)+(c>>16); assert (c&0xffff)+(c>>16)==0xffff
        assert struct.unpack('>HHH',f[34:40])==(7700,50123,n-34) and f[42:46]==b'NRD1'
        sq,sh=struct.unpack('>II',f[46:54]); assert sq==seq,(sq,seq); seq+=1
        iq=f[54:]; assert len(iq)==P
        pos+=sh-short0; short0=sh      # what the radio says it left out is exactly what is missing
        for j in range(0,P,4): assert struct.unpack_from('<I',iq,j)[0]==src(pos+j),('sample',sq,j)
        pos+=P; got+=P
    sizes.add(len(b))
print(f'payload {PAY} at {RATE/1e6} Msps, link {LINK/1e6} MB/s, limit {LIMIT}: {len(delivered)} blocks {sizes} x{per} packets, {got/2/t/1e6:.2f} Msps delivered, left out {100*short0/(pos or 1):.1f}%, up to {maxq} blocks queued')
