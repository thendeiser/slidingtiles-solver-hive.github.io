/* refgrid0.js - reference board grid rows 1-8 of 64.
 * Run-length encoded comma-separated 12-bit RGB groups: "abc*N" means N repeats of group abc.
 * Rows are written at explicit indices, so load order does not matter. */
window.REF_ROWS=window.REF_ROWS||[];
window.REF_ROWS[0]="ed6,ed8,fe8*2,feb,fec*4,fee,fff*6,ffd,ffa,fea,ffb,ffe*4,fea*27,fe9,fe8*12";
window.REF_ROWS[1]="eb1,eb2*16,ea1,ea0*8,ea1*35,db2*2,ea0";
window.REF_ROWS[2]="eb0,e94,f86*29,f54,be9*30,8e6,ea0";
window.REF_ROWS[3]="eb0,e94,f65,f54*28,f33,be9,8e7,8e6*28,5d4,ea0";
window.REF_ROWS[4]="eb0,e84,f65,e54*28,e32,be9,8d7,7d6*28,5d4,ea0";
window.REF_ROWS[5]="eb0,e84,e65,e54*17,e32*8,e54*3,e32,be9,8d6,7d6*16,6d5,5c4*8,7d6*3,5c4,ea0";
window.REF_ROWS[6]="ea0,e84,e65,e54*16,e44,d64,dda*5,dca,e32,e54*3,e32,be9,8d6,7d6*16,6c5,9c6,fca*5,dc9,5c4,7d6*3,5c4,ea0";
window.REF_ROWS[7]="ea0,e84,e65,d43,d32*3,e43,e54,e43,d32*3,e43,e54*3,e43,d32*2,d64,be9*5,bd8,d32*3,e54,d32,ae9,7d6,5c4*4,6c5,7d6,5c4*4,6c5,7d6*3,6c5,5c4,6c4,9b5,f97*2,f98*3,da7,6c4,5c4*2,7d6,5c4,ea0";
