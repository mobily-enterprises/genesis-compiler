require_relative 'helpers'

class App
  def run
    self.save
    helper()
    puts 'x'
    [1, 2].each do |item|
      item.to_s
    end
    missing_call(1)
  end

  def save
  end
end
