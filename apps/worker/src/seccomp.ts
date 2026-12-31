/**
 * The system calls that the media tools need, as numbers of x86-64. Every
 * other call fails with EPERM. No call here creates a socket of any family,
 * another process, a namespace or a file in memory.
 */
const allowed = {
  read: 0,
  write: 1,
  close: 3,
  fstat: 5,
  lseek: 8,
  mmap: 9,
  mprotect: 10,
  munmap: 11,
  brk: 12,
  rt_sigaction: 13,
  rt_sigprocmask: 14,
  rt_sigreturn: 15,
  pread64: 17,
  pwrite64: 18,
  readv: 19,
  writev: 20,
  access: 21,
  sched_yield: 24,
  mremap: 25,
  madvise: 28,
  nanosleep: 35,
  getpid: 39,
  execve: 59,
  exit: 60,
  // The first process of the sandbox waits for the tool.
  wait4: 61,
  uname: 63,
  fcntl: 72,
  ftruncate: 77,
  gettimeofday: 96,
  getrusage: 98,
  sysinfo: 99,
  getuid: 102,
  getgid: 104,
  geteuid: 107,
  getegid: 108,
  // Only up to the limit for locked memory.
  mlock: 149,
  arch_prctl: 158,
  gettid: 186,
  futex: 202,
  sched_getaffinity: 204,
  getdents64: 217,
  set_tid_address: 218,
  restart_syscall: 219,
  clock_gettime: 228,
  clock_nanosleep: 230,
  exit_group: 231,
  tgkill: 234,
  openat: 257,
  newfstatat: 262,
  set_robust_list: 273,
  prlimit64: 302,
  getrandom: 318,
  statx: 332,
  rseq: 334,
};
const CLONE = 56;
const CLONE3 = 435;

const CLONE_THREAD = 0x0001_0000;
/** Every flag that creates a namespace. */
const CLONE_NEW = 0x7e02_0000;
const AUDIT_ARCH_X86_64 = 0xc000_003e;
/** Calls of the x32 interface have this bit and other meanings. */
const X32_BIT = 0x4000_0000;

// Classic BPF, see linux/filter.h and linux/seccomp.h.
const LOAD = 0x20;
const AND = 0x54;
const JUMP_EQUAL = 0x15;
const JUMP_GREATER_OR_EQUAL = 0x35;
const RETURN = 0x06;
/** Offsets in the data of a call. */
const NUMBER = 0;
const ARCHITECTURE = 4;
const FIRST_ARGUMENT = 16;

const ALLOW = 0x7fff_0000;
const KILL_PROCESS = 0x8000_0000;
const fail = (errno: number) => 0x0005_0000 + errno;
const EPERM = 1;
const ENOSYS = 38;

type Instruction = [code: number, yes: number, no: number, value: number];

/**
 * A filter for `bwrap --seccomp`, or null on a processor without a list. The
 * numbers differ between processors, so another one needs its own list and
 * tests.
 */
export function createFilter(architecture: string): Buffer | null {
  if (architecture !== 'x64') return null;
  // A jump counts the instructions that it skips.
  const program: Instruction[] = [
    [LOAD, 0, 0, ARCHITECTURE],
    [JUMP_EQUAL, 1, 0, AUDIT_ARCH_X86_64],
    [RETURN, 0, 0, KILL_PROCESS],
    [LOAD, 0, 0, NUMBER],
    [JUMP_GREATER_OR_EQUAL, 0, 1, X32_BIT],
    [RETURN, 0, 0, KILL_PROCESS],
    // Its flags are in memory, where a filter cannot check them. The C library
    // then uses `clone`.
    [JUMP_EQUAL, 0, 1, CLONE3],
    [RETURN, 0, 0, fail(ENOSYS)],
    // Threads only. One process means that its limits cover the whole sandbox.
    [JUMP_EQUAL, 0, 5, CLONE],
    [LOAD, 0, 0, FIRST_ARGUMENT],
    [AND, 0, 0, CLONE_THREAD | CLONE_NEW],
    [JUMP_EQUAL, 0, 1, CLONE_THREAD],
    [RETURN, 0, 0, ALLOW],
    [RETURN, 0, 0, fail(EPERM)],
    ...Object.values(allowed).flatMap((number): Instruction[] => [
      [JUMP_EQUAL, 0, 1, number],
      [RETURN, 0, 0, ALLOW],
    ]),
    [RETURN, 0, 0, fail(EPERM)],
  ];
  const filter = Buffer.alloc(program.length * 8);
  program.forEach(([code, yes, no, value], index) => {
    filter.writeUInt16LE(code, index * 8);
    filter.writeUInt8(yes, index * 8 + 2);
    filter.writeUInt8(no, index * 8 + 3);
    filter.writeUInt32LE(value, index * 8 + 4);
  });
  return filter;
}
