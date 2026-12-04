# Official Scenario Trace (ABC Trading — SKU M-01 / Warehouse W-01)

Generated automatically by `scripts/trace.js` against an isolated temporary SQLite database seeded with the `main` scenario.

## 1. Stock Summary Per Step

| Event | Who | Request ID | Result | Applied Qty | Quantity Unfulfilled | On-Hand | Quality-Held | Total Reserved | Available |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Start | - | - | initial | 0 | 0 | 100 | 10 | 30 | 60 |
| R-01 (Reserve 50 for O-101) | u-sales-1 (Sales) | R-01 | accepted | 50 | 0 | 100 | 10 | 80 | 10 |
| R-02 (Reserve 25 for O-102, partial) | u-sales-1 (Sales) | R-02 | partial | 10 | 15 | 100 | 10 | 90 | 0 |
| D-01 (Dispatch 20 for O-101) | u-wh-1 (Warehouse) | D-01 | accepted | 20 | 0 | 80 | 10 | 70 | 0 |
| D-01 repeat (Replay D-01) | u-wh-1 (Warehouse) | D-01 | replayed | 0 | 0 | 80 | 10 | 70 | 0 |
| C-01 (Cancel 30 for O-101) | u-sales-1 (Sales) | C-01 | accepted | 30 | 0 | 80 | 10 | 40 | 30 |
| R-03 (Reserve 15 for O-102, partial) | u-sales-1 (Sales) | R-03 | accepted | 15 | 0 | 80 | 10 | 55 | 15 |

## 2. Order Balances Per Step (O-100, O-101, O-102)

| Step | Order | Ordered | Active Reservation | Dispatched | Cancelled | Open Unreserved |
| --- | --- | --- | --- | --- | --- | --- |
| Start | O-100 | 30 | 30 | 0 | 0 | 0 |
| Start | O-101 | 50 | 0 | 0 | 0 | 50 |
| Start | O-102 | 25 | 0 | 0 | 0 | 25 |
| R-01 (Reserve 50 for O-101) | O-100 | 30 | 30 | 0 | 0 | 0 |
| R-01 (Reserve 50 for O-101) | O-101 | 50 | 50 | 0 | 0 | 0 |
| R-01 (Reserve 50 for O-101) | O-102 | 25 | 0 | 0 | 0 | 25 |
| R-02 (Reserve 25 for O-102, partial) | O-100 | 30 | 30 | 0 | 0 | 0 |
| R-02 (Reserve 25 for O-102, partial) | O-101 | 50 | 50 | 0 | 0 | 0 |
| R-02 (Reserve 25 for O-102, partial) | O-102 | 25 | 10 | 0 | 0 | 15 |
| D-01 (Dispatch 20 for O-101) | O-100 | 30 | 30 | 0 | 0 | 0 |
| D-01 (Dispatch 20 for O-101) | O-101 | 50 | 30 | 20 | 0 | 0 |
| D-01 (Dispatch 20 for O-101) | O-102 | 25 | 10 | 0 | 0 | 15 |
| D-01 repeat (Replay D-01) | O-100 | 30 | 30 | 0 | 0 | 0 |
| D-01 repeat (Replay D-01) | O-101 | 50 | 30 | 20 | 0 | 0 |
| D-01 repeat (Replay D-01) | O-102 | 25 | 10 | 0 | 0 | 15 |
| C-01 (Cancel 30 for O-101) | O-100 | 30 | 30 | 0 | 0 | 0 |
| C-01 (Cancel 30 for O-101) | O-101 | 50 | 0 | 20 | 30 | 0 |
| C-01 (Cancel 30 for O-101) | O-102 | 25 | 10 | 0 | 0 | 15 |
| R-03 (Reserve 15 for O-102, partial) | O-100 | 30 | 30 | 0 | 0 | 0 |
| R-03 (Reserve 15 for O-102, partial) | O-101 | 50 | 0 | 20 | 30 | 0 |
| R-03 (Reserve 15 for O-102, partial) | O-102 | 25 | 25 | 0 | 0 | 0 |

## 3. D-01 Repeat: Original Response and Current Balances

- `replayed`: `true`

### Exact Original Stored Response (D-01)

```json
{
  "requestId": "D-01",
  "action": "DISPATCH",
  "orderId": "O-101",
  "quantity": 20,
  "order": {
    "id": "O-101",
    "orderedQty": 50,
    "reservedQty": 30,
    "dispatchedQty": 20,
    "cancelledQty": 0,
    "openUnreservedQty": 0
  },
  "stock": {
    "sku": "M-01",
    "warehouse": "W-01",
    "onHand": 80,
    "qualityHeld": 10,
    "reserved": 70,
    "available": 0
  }
}
```

### Live `current` Balances Returned With Replay

```json
{
  "stock": {
    "sku": "M-01",
    "warehouse": "W-01",
    "onHand": 80,
    "qualityHeld": 10,
    "reserved": 70,
    "available": 0
  },
  "order": {
    "id": "O-101",
    "orderedQty": 50,
    "reservedQty": 30,
    "dispatchedQty": 20,
    "cancelledQty": 0,
    "openUnreservedQty": 0
  }
}
```
