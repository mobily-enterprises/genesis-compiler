#include "util.h"
#include <cstdio>

class Runner {
public:
    void run() {
        this->step();
        helper();
        printf("x");
        auto f = [](int x) { return x; };
        f(1);
    }
    void step() {}
};

int main() {
    Runner runner;
    runner.run();
    return 0;
}
