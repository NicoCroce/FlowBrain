class Payments
  def charge(amount)
    Repository.save(amount)
  rescue ArgumentError => e
    Repository.revert(amount)
    raise Errors.adapt(e)
  ensure
    Audit.register("fin")
  end
end
