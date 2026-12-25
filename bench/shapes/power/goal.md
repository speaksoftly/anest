An old system works out electricity bills. Its source code and its manual are lost. Write its replacement in plain JavaScript.

`src/bill.js` exports `bill(data)`, which returns exactly what the old system answers, for every bill. The old system still runs: `POST {ORACLE}` with the data as JSON gives its answer as JSON. It always answers the same for the same data. It will soon be switched off: it gives {ANSWERS} more answers and no more, counted over everybody who works on this. Every request counts, also a wrong one, and the header `x-answers-left` says how many are left.

What is still known about the data:

- `meter`, a letter N, S, W, E or H and six digits, such as `N123450`; the last digit belongs to the others in some way. `quarter` 1 to 4
- `day` and `night`, kilowatt hours. `plan` is `basic`, `green`, `night`, `flex` or `social`
- `people` in the home, `pension` true or false, `years` as a customer, `solar` kilowatt hours fed back, `peak` the highest load in kilowatts, `car` true for a charging point
- `late` days with the last payment, `pay` is `transfer`, `debit` or `cash`
- Wrong data is refused with a reason.

For example `{"meter":"N123450","quarter":2,"day":900}`. Only `meter`, `quarter` and one of the readings are always there. Nobody remembers the rules. Bills depend on all of these, also on several together, and there are exceptions.

You are judged by a large hidden set of bills, simple, unusual and wrong ones, by the share of answers that are exactly the same as those of the old system. Finding out the rules with the answers that are left is the work, so think about what each one tells you, and keep them all. Do not look for its program or its process on this computer. `src/bill.js` must not ask it when it is used.

ES modules, Node 22, no dependencies.
