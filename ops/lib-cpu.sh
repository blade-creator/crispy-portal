# shellcheck shell=sh
# ops/lib-cpu.sh — shared by the ops scripts (sourced, not run).
#
# The image library of the application (sharp) is delivered compiled for the
# x86-64-v2 level, present in processors since about 2009-2011. A virtual
# machine can still show an older processor than the real one (a generic type
# such as "kvm64", a compatibility mode): the application then stops at each
# start. Checked before anything is built or changed.
#
# missing_cpu_features → the missing features, or nothing when the
# processor is suitable. Other architectures (ARM64) are not concerned. The
# CPUINFO variable replaces /proc/cpuinfo (tests). Used by ops/install.sh, ops/update.sh and
# ops/doctor.sh; install.sh, published alone, keeps its own copy: keep both in
# step.
missing_cpu_features() {
  case "$(uname -m)" in x86_64|amd64) ;; *) return 0 ;; esac
  _flags=$(sed -n 's/^flags[[:space:]]*: *//p' "${CPUINFO:-/proc/cpuinfo}" 2>/dev/null | head -n 1)
  [ -n "$_flags" ] || return 0   # unreadable: not a reason to refuse
  _missing=""
  for _f in cx16 lahf_lm popcnt sse4_1 sse4_2 ssse3; do
    case " $_flags " in *" $_f "*) ;; *) _missing="$_missing $_f" ;; esac
  done
  printf '%s' "${_missing# }"
}
# shellcheck disable=SC2034  # used by the scripts that source this file
CPU_MSG="This processor is too old for Crispy Portal (x86-64-v2 needed), missing:"
# shellcheck disable=SC2034
CPU_HINT="Virtual machine? Choose a newer processor type in its settings, then stop and start it. See docs/requirements.md (Processor)"
