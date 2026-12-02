# Multi-product inventory lock ordering — Stage 17

**Isolated CI regression only. No order API or production SQL function is implemented.**

## Locking rule proposed
For a basket containing multiple products, sort product UUIDs in a single canonical ascending order and acquire/update their rows in that order inside one transaction. Do not rely on client cart order, JSON key order, or incidental query plans.

## Test
Two independent PostgreSQL 13 sessions submit the same two products in opposite input order. The test implementation normalizes both baskets to UUID ascending, decrements stock conditionally, inserts reservations in the same transaction, and asserts both transactions finish with exactly two reserved units per product and zero remaining stock from an initial stock of two.

## Limits
This validates the deterministic-order pattern for two products and two sessions. It does not prove absence of all deadlocks across arbitrary SQL paths, triggers, admin inventory edits, or foreign-key interactions. A production service must use a transaction timeout/retry policy for SQLSTATE 40P01 and 40001, roll back the entire basket on any item failure, and ensure every code path follows the same lock order. No real data or hosting database is touched.
