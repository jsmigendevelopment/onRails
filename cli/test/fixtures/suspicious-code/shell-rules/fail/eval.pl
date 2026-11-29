# Inert test fixture for issue 882: nothing here is ever run.
eval $code;
eval "print 1";
eval(qq{print 2});
my $r = eval q{ 1 + 1 };
eval $code or die $@;
$text =~ s/x/$code/ee;
s|a|b|gee;
s{x}{$code}ee;
s(a)(b)ee;
