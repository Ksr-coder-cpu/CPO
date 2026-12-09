"""결과 표에서 그래프 2개를 그린다.

입력:  results/seed54_trace.csv  (sim/export_trace.js가 만든 광출력 기록)
       results/runs_300.csv      (sim/run_batch.js가 만든 300회 반복 결과)
출력:  results/fig1_power_trace.png, results/fig2_cure_shift.png
사용법: python analysis/make_figures.py
필요:  pandas, matplotlib, 한글 글꼴(나눔고딕, 맑은 고딕, 애플고딕 중 하나)
"""
import pathlib

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib import font_manager as fm

ROOT = pathlib.Path(__file__).resolve().parent.parent
RES = ROOT / 'results'

# 설치된 한글 글꼴 중 첫 번째를 사용
installed = {f.name for f in fm.fontManager.ttflist}
for name in ('NanumGothic', 'Nanum Gothic', 'Malgun Gothic', 'AppleGothic', 'Noto Sans CJK KR'):
    if name in installed:
        plt.rcParams['font.family'] = name
        break
plt.rcParams.update({
    'axes.unicode_minus': False, 'font.size': 14, 'axes.labelsize': 14,
    'xtick.labelsize': 12, 'ytick.labelsize': 12,
    'axes.spines.top': False, 'axes.spines.right': False,
    'xtick.direction': 'out', 'ytick.direction': 'out',
})
NAVY, GREY, AMBER, TINT, META = '#001C57', '#8A93A3', '#A85F00', '#EEF3FF', '#5B6472'
SIZE, DPI = (3.92, 3.33), 300
GOAL_SHIFT = 0.2   # 설계 목표: 경화 후 위치 변화 0.2 um 이하


def fig_power_trace():
    """영상과 같은 실행(시드 54)의 광출력 변화."""
    tr = pd.read_csv(RES / 'seed54_trace.csv')
    t_search = tr.loc[tr.phase != 'vision', 't_s'].iloc[0]          # 탐색 시작
    t_cure = tr.loc[tr.phase == 'cure', 't_s'].iloc[0]              # 정렬 완료, 경화 시작
    t_end = tr.t_s.iloc[-1]
    fig, ax = plt.subplots(figsize=SIZE, constrained_layout=True)
    ax.axvspan(t_search, t_cure, color=TINT, lw=0, zorder=0)
    ax.plot(tr.t_s, tr.power_dBm, color=NAVY, lw=0.9, zorder=3)
    ax.set_xlim(-1.5, 38.5); ax.set_ylim(-78, 16)
    ax.set_xticks([0, 10, 20, 30]); ax.set_yticks([-60, -40, -20, 0])
    for x, s in ((t_search / 2, '비전'), ((t_search + t_cure) / 2, '탐색·미세 조정'), ((t_cure + t_end) / 2, '경화·검증')):
        ax.text(x, 9.5, s, ha='center', va='center', fontsize=12, color=META)
    plateau = tr[(tr.t_s > 5) & (tr.t_s < 8.5)].power_dBm.median()   # 가짜 최대점에서 머문 구간
    ax.annotate('가짜\n최대점', xy=(6.6, plateau + 1.5), xytext=(3.9, -16), fontsize=13, color=META,
                ha='left', va='center', linespacing=1.15,
                arrowprops=dict(arrowstyle='-', lw=0.7, color=META, shrinkA=1, shrinkB=1))
    p_done = tr[tr.t_s <= t_cure].power_dBm.iloc[-1]
    ax.annotate(f'정렬 완료\n탐색 시작 후 {t_cure - t_search:.1f} s', xy=(t_cure, p_done - 1.5), xytext=(37.8, -30),
                fontsize=13, color=NAVY, ha='right', va='center',
                arrowprops=dict(arrowstyle='-', lw=0.7, color=NAVY, shrinkA=2, shrinkB=1))
    ax.text(3.9, -68, '빛이 없을 때의 바닥 노이즈', fontsize=12, color=META, ha='left', va='center')
    ax.set_xlabel('경과 시간 (s)'); ax.set_ylabel('광출력 (dBm)')
    fig.savefig(RES / 'fig1_power_trace.png', dpi=DPI)
    plt.close(fig)


def fig_cure_shift():
    """경화 중 틀어짐 보정을 켠 300회와 끈 300회의 경화 후 위치 변화."""
    runs = pd.read_csv(RES / 'runs_300.csv')
    fig, ax = plt.subplots(figsize=SIZE, constrained_layout=True)
    rng = np.random.default_rng(0)
    for i, (cfg, c) in enumerate((('on', NAVY), ('off', GREY))):
        v = runs.loc[runs.config == cfg, 'cureShift'].values
        ax.scatter(i + rng.uniform(-0.17, 0.17, len(v)), v, s=6, color=c, alpha=0.35, lw=0, zorder=2)
        ax.boxplot(v, positions=[i], widths=0.5, showfliers=False, whis=(0, 100),
                   medianprops=dict(color=c, lw=2.4), boxprops=dict(color=c, lw=1),
                   whiskerprops=dict(color=c, lw=1), capprops=dict(color=c, lw=1), zorder=3)
        npass = int((v <= GOAL_SHIFT).sum())
        label = f'{len(v)}회 모두 달성' if npass == len(v) else f'{npass}회 달성'
        if i == 0:
            ax.text(0.34, float(np.median(v)), label, ha='left', va='center', fontsize=13, color=NAVY)
        else:
            ax.text(i, v.max() + 0.035, label, ha='center', va='bottom', fontsize=13, color=META)
    ax.axhline(GOAL_SHIFT, color=AMBER, lw=1, ls=(0, (4, 3)), zorder=1)
    ax.text(1.55, GOAL_SHIFT + 0.012, f'목표 {GOAL_SHIFT} µm 이하', ha='right', va='bottom', fontsize=13, color=AMBER)
    n_on, n_off = (runs.config == 'on').sum(), (runs.config == 'off').sum()
    ax.set_xticks([0, 1]); ax.set_xticklabels([f'보정 켬\n{n_on}회', f'보정 끔\n{n_off}회'])
    ax.set_xlim(-0.6, 1.6); ax.set_ylim(0, 0.86); ax.set_yticks([0, 0.2, 0.4, 0.6, 0.8])
    ax.set_ylabel('경화 후 위치 변화 (µm)')
    fig.savefig(RES / 'fig2_cure_shift.png', dpi=DPI)
    plt.close(fig)


if __name__ == '__main__':
    fig_power_trace()
    fig_cure_shift()
    print('saved', RES / 'fig1_power_trace.png', RES / 'fig2_cure_shift.png')
