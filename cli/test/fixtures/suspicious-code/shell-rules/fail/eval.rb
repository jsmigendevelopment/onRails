# Inert test fixture for issue 882: nothing here is ever run.
eval code
eval(code)
Kernel.eval(code)
binding.eval code
instance_eval code
obj.class_eval <<~RUBY
  def x = 1
RUBY
module_eval "def y; end"
send(:eval, code)
