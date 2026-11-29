# Inert test fixture for issue 882: blocks are not strings, and names that start like the call are not calls.
obj.instance_eval { 1 }
obj.instance_eval do
  2
end
Klass.class_eval(&block)
Klass.module_eval(&block)
eval_count = 3
evaluated = items.map(&:value)
puts "time to evaluate"
