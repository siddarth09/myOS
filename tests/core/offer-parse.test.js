import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOffer } from '../../js/core/offer-parse.js';

const knownCompanies = ['Humanoid', 'Boston Dynamics', 'Figure AI', 'Agility Robotics', 'Apptronik', '1X Technologies'];
const values = (result) => Object.fromEntries(Object.entries(result).map(([k, v]) => [k, v.value]));

const LETTERS = {
  'US annual with bonus and equity': [`Boston Dynamics, Inc.
200 Smith Street, Waltham, MA 02451
March 12, 2027

Dear Siddarth,

On behalf of Boston Dynamics, Inc. (the "Company"), I am pleased to offer you the position of Robotics Software Engineer II, reporting to the Director of Controls. Your start date will be June 1, 2027.

Your annual base salary will be $145,000, paid semi-monthly in installments of $6,041.67. You will also receive a one-time sign-on bonus of $20,000 and a relocation allowance of up to $7,500. Subject to board approval you will be granted restricted stock units valued at $80,000, vesting over four years from July 1, 2027.

This offer expires on March 26, 2027.`,
  { company: 'Boston Dynamics', role: 'Robotics Software Engineer II', startDate: '2027-06-01', salaryAmount: 145000, salaryPeriod: 'year', currency: 'USD' }],

  'UK letter from Humanoid, day-first date': [`Humanoid Ltd
London, 14 April 2027

Dear Siddarth
We are delighted that you will be joining Humanoid as a Senior Controls Engineer. Your employment will commence on 1 June 2027.
Your salary will be £72,500 per annum, payable monthly in arrears. You will be eligible for a discretionary bonus of up to £10,000 and share options worth £25,000.
Please sign and return this letter by 30 April 2027.`,
  { company: 'Humanoid', role: 'Senior Controls Engineer', startDate: '2027-06-01', salaryAmount: 72500, salaryPeriod: 'year', currency: 'GBP' }],

  'hourly contract, numeric US date': [`Agility Robotics is excited to offer you the Robotics Test Technician position. Start Date: 06/14/2027
Compensation: You will be paid an hourly rate of $48.50 per hour, with overtime where the law requires it. A $1,000 equipment stipend is included.`,
  { company: 'Agility Robotics', role: 'Robotics Test Technician', startDate: '2027-06-14', salaryAmount: 48.5, salaryPeriod: 'hour', currency: 'USD' }],

  'monthly euro salary, dotted date': [`1X Technologies AS is pleased to offer you employment as a Mechatronics Engineer. Start date: 15.08.2027.
Your gross monthly salary is €6.250 per month. Pension contributions of €400 are paid on top.`,
  { company: '1X Technologies', role: 'Mechatronics Engineer', startDate: '2027-08-15', salaryAmount: 6250, salaryPeriod: 'month', currency: 'EUR' }],

  'short email with $145k and ISO date': [`Hi Sid! Welcome to Figure AI! We'd love you to join as a Humanoid Locomotion Engineer. $145k base, $30k signing bonus, 0.05% equity. You would start on 2027-07-06. Let us know by 2027-05-01.`,
  { company: 'Figure AI', role: 'Humanoid Locomotion Engineer', startDate: '2027-07-06', salaryAmount: 145000, salaryPeriod: 'year', currency: 'USD' }],

  'Indian CTC with lakh grouping': [`Company: Addverb Technologies Pvt Ltd
Designation and Job Title: Robotics Engineer
Date of joining: 1st July 2027
Your annual CTC will be ₹24,00,000 per annum. A joining bonus of ₹2,00,000 is payable after 90 days.`,
  { company: 'Addverb Technologies', role: 'Robotics Engineer', startDate: '2027-07-01', salaryAmount: 2400000, salaryPeriod: 'year', currency: 'INR' }],

  'PDF text with broken spacing and lines': [`Apptronik ,  Inc .
Dear   Siddarth ,
Apptronik , Inc .  is  thrilled  to
offer  you  the  position  of  Robotics
Software   Engineer ,  Locomotion .  Your  first  day  will  be
Monday ,  June
7 ,  2027 .
Your  starting  annual  salary  will  be  $ 152 ,
500  per  year ,  less  deductions .  You  will  receive  a  sign - on  bonus  of  $ 15 , 000 .`,
  { company: 'Apptronik', role: 'Robotics Software Engineer, Locomotion', startDate: '2027-06-07', salaryAmount: 152500, salaryPeriod: 'year', currency: 'USD' }],

  'bonus and equity come before the salary': [`Dear Sid,
You will receive a $25,000 signing bonus and equity valued at $200,000. As a Perception Engineer at Boston Dynamics, you will earn a base salary of USD 160,000 annually. Total compensation is $225,000. We expect you to begin on September 13, 2027.`,
  { company: 'Boston Dynamics', role: 'Perception Engineer', startDate: '2027-09-13', salaryAmount: 160000, salaryPeriod: 'year', currency: 'USD' }],

  'term sheet table': [`OFFER SUMMARY
Company: Dexterity Labs
Position: Senior Robotics Engineer
Start Date: Aug. 2, 2027
Location: Redwood City, CA
Base Salary: $170,000 / year
Sign-on Bonus: $10,000
Equity: 12,000 options ($96,000)`,
  { company: 'Dexterity Labs', role: 'Senior Robotics Engineer', startDate: '2027-08-02', salaryAmount: 170000, salaryPeriod: 'year', currency: 'USD' }],
};

for (const [name, [text, expected]] of Object.entries(LETTERS)) {
  test(name, () => {
    const result = parseOffer(text, { knownCompanies });
    assert.deepEqual(values(result), expected);
    for (const [key, { confidence }] of Object.entries(result)) {
      const guessed = key === 'salaryPeriod' && text.includes('$145k base,'); // that letter never says "per year"
      assert.ok(guessed ? confidence < 0.5 : confidence >= 0.7 && confidence < 1, `${key} confidence ${confidence}`);
    }
  });
}

test('works without a list of known companies', () => {
  for (const [name, [text, expected]] of Object.entries(LETTERS)) {
    assert.equal(parseOffer(text).company.value, expected.company, name);
  }
});

test('"Humanoid" in a job title is not the company', () => {
  const text = 'We are pleased to offer you the Humanoid Robotics Engineer role at Boston Dynamics.';
  assert.equal(parseOffer(text, { knownCompanies }).company.value, 'Boston Dynamics');
  const vague = parseOffer('You will build humanoid robots as a Humanoid Controls Engineer.', { knownCompanies });
  assert.equal(vague.company.value, null);
});

test('06/01/2027 is ambiguous: read by currency, with low confidence', () => {
  const us = parseOffer('Your start date is 06/01/2027. Salary: $100,000 per year.').startDate;
  const uk = parseOffer('Your start date is 06/01/2027. Salary: £60,000 per year.').startDate;
  assert.equal(us.value, '2027-06-01');
  assert.equal(uk.value, '2027-01-06');
  assert.ok(us.confidence < 0.7 && uk.confidence < 0.7);
});

test('other dates are not taken for the start date', () => {
  const text = 'March 1, 2027. Your start date is to be agreed. This offer expires on June 1, 2027. Sign by 2027-05-20.';
  assert.deepEqual(parseOffer(text).startDate, { value: null, confidence: 0 });
});

test('bonus or equity alone is never the salary', () => {
  const result = parseOffer('You will receive a sign-on bonus of $20,000 and RSUs valued at $100,000.');
  for (const key of ['salaryAmount', 'salaryPeriod', 'currency']) assert.deepEqual(result[key], { value: null, confidence: 0 });
});

test('ambiguous salaries come back with low confidence', () => {
  const range = parseOffer('The base salary is $140,000 - $160,000 per year.').salaryAmount;
  assert.equal(range.value, 140000);
  assert.ok(range.confidence <= 0.5);
  const twoFigures = parseOffer('Base salary: $140,000 per year. Your annual base salary is $150,000 per year.').salaryAmount;
  assert.ok(twoFigures.confidence <= 0.5);
  const noPeriod = parseOffer('Your salary will be $120,000.');
  assert.equal(noPeriod.salaryPeriod.value, 'year');
  assert.ok(noPeriod.salaryPeriod.confidence < 0.5);
  assert.ok(parseOffer('Attached: $130,000.').salaryAmount.confidence < 0.3);
});

test('other ways of putting the same facts', () => {
  const get = (text) => values(parseOffer(text, { knownCompanies }));
  assert.equal(get('Dear Siddarth\nBoston Dynamics is pleased to offer you a role.').company, 'Boston Dynamics');
  assert.equal(get('We are pleased to offer you a position with Collaborative Robotics, Inc.').company, 'Collaborative Robotics');
  assert.equal(get('We offer you the position of robotics software engineer at our Boston office.').role, 'robotics software engineer');
  assert.equal(get('June 7, 2027 will be your first day.').startDate, '2027-06-07');
  assert.equal(get('Your employment begins on the 3rd of May 2027.').startDate, '2027-05-03');
  assert.equal(get('Your start date is 25/05/2027.').startDate, '2027-05-25');
  const email = get("We are thrilled that you will join Humanoid as our next Sr. Robotics Engineer, Manipulation. You'll start on July 12, 2027.");
  assert.deepEqual([email.company, email.role, email.startDate], ['Humanoid', 'Sr. Robotics Engineer, Manipulation', '2027-07-12']);
  const table = get('Title: Controls Engineer\nEmployer: Humanoid\nStarting: 5 July 2027\nPay: 5500 GBP monthly');
  assert.deepEqual(Object.values(table), ['Humanoid', 'Controls Engineer', '2027-07-05', 5500, 'month', 'GBP']);
  const pay = (text) => { const v = get(text); return [v.salaryAmount, v.salaryPeriod, v.currency]; };
  assert.deepEqual(pay('Salary: 24 LPA'), [2400000, 'year', 'INR']);
  assert.deepEqual(pay('Base pay: CAD $120,000.00 per annum'), [120000, 'year', 'CAD']);
  assert.deepEqual(pay('Your salary is $12,083.33 per month, which is $145,000 annualized.'), [145000, 'year', 'USD']);
  assert.deepEqual(pay('You will be paid $60/hr. Health insurance of up to $1,000,000 is included.'), [60, 'hour', 'USD']);
  assert.deepEqual(pay('An annual target bonus of 10% applies to your base salary of $130,000 per year.'), [130000, 'year', 'USD']);
  assert.deepEqual(pay('Salary: 65,000 EUR per year'), [65000, 'year', 'EUR']);
});

test('empty or unrelated text', () => {
  for (const text of ['', null, undefined, 'Thanks for your interest. We will not be moving forward.']) {
    for (const f of Object.values(parseOffer(text))) assert.deepEqual(f, { value: null, confidence: 0 });
  }
});

test('adversarial letters', () => {
  const known = [...knownCompanies, 'Sanctuary AI', 'Tesla'];
  const get = (text) => values(parseOffer(text, { knownCompanies: known }));
  const pay = (text) => { const v = get(text); return [v.salaryAmount, v.salaryPeriod]; };

  assert.deepEqual(pay('Your bi-weekly base pay will be $5,576.92 (annualized to $145,000.00).'), [145000, 'year']);
  assert.deepEqual(pay('You will be paid $12,083.33 per month, equivalent to $145,000.00 on an annualized basis.'), [145000, 'year']);
  assert.deepEqual(pay('Your bi-weekly base pay will be $5,576.92.'), [null, null], 'a pay cheque is not a yearly salary');
  assert.deepEqual(pay('A sign-on bonus of $30,000 is payable within 30 days. Your base salary will be $145,000.00 per annum.'), [145000, 'year']);

  const expiry = get('If you accept this offer by March 26, 2027, your employment will begin on or about June 1, 2027.');
  assert.deepEqual([expiry.company, expiry.startDate], [null, '2027-06-01'], 'a date is not a company');
  assert.equal(get('Please respond no later than March 26, 2027. June 1, 2027 is the proposed start date.').startDate, '2027-06-01');

  const sender = get('Hi Sid, I work as a Senior Engineering Manager at Agility Robotics. As the Hiring Manager, I am excited for you to join as a Controls Engineer.');
  assert.deepEqual([sender.company, sender.role], ['Agility Robotics', 'Controls Engineer']);
  assert.equal(get("We're pleased to offer you full-time employment at Tesla as Mechanical Design Engineer.").role, 'Mechanical Design Engineer');
  assert.equal(get('SANCTUARY AI\nVancouver, BC\nWe are pleased to offer you the role of Controls Engineer.').company, 'Sanctuary AI');

  const uk = get(`Private and confidential
14 April 2027
I am delighted to offer you the post of Robotics Engineer with SKL Robotics Limited (trading as "Humanoid") (the "Company").
Start date: 1 June 2027
Salary: £65,000 per annum gross, paid monthly on the 28th.
Please confirm acceptance by 28 April 2027.
Yours sincerely
Founder & CEO`);
  assert.deepEqual(Object.values(uk), ['Humanoid', 'Robotics Engineer', '2027-06-01', 65000, 'year', 'GBP']);
});
