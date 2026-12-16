# Fixture: averages divide by the wrong count.
def mean(xs):
    return sum(xs) / (len(xs) + 1)
