f←⊃0⎕NINFO⍠1⊢(2 ⎕NQ'.' 'GetEnvironment' 'DYALOG'),'/StartupSession/Link/*.apl?'
g←{n←⎕NS'' ⋄ +/{0::0 ⋄ 1⊣2 n.⎕FIX'file://',⍵}¨f}
⎕←'FIXED',+/g¨⍳40
⎕OFF
