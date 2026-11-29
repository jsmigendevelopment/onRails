# Inert test fixture for issue 882: the block form is Perl's try, and a name is not a call.
eval { risky() };
print "failed: $@" if $@;
my %opts = (eval => 1);
my $v = $opts{eval};
$object->eval;
sub evaluate { return 1 }
$text =~ s/a/b/g;
my $w = $s{a}{b};
$text =~ s{a}{b}g;
