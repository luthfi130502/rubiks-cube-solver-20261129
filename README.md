# Rubik's Cube Solver — make.fun entry

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/luthfi130502/rubiks-cube-solver-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/luthfi130502/rubiks-cube-solver-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

Entry for the [make.fun bounty "Build the best Rubik's Cube solver, 29 November 2026"](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).

A two-phase Rubik's Cube solver written from scratch in TypeScript (`main.ts`, no dependencies): cubie model → coordinate representation → BFS pruning tables → IDA* phase 1 (reach G1) + IDA* phase 2, enumerating and ranking multiple phase-1 solutions and keeping the shortest total. Practice-set score 646,542 / 1,000,000 (house baseline 564,967 on the same set), deterministic across runs.
