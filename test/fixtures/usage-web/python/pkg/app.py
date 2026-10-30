from . import util
from .util import shout as yell
import pkg.other


class Service:
    @staticmethod
    def helper():
        return 1

    def run(self, item):
        self.helper()
        yell(item)
        util.shout(item)
        pkg.other.format(item)
        item.format()
        print(len(item))
        handler = lambda value: value
        handler(item)
        raise ValueError('x')


def main():
    Service().run('x')
